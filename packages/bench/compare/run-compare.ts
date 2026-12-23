import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
	getGzipSize,
	getBrotliSize,
	getZstdSize,
} from '@minification-benchmarks/utils/get-size.ts';
import type { BenchmarkError, BenchmarkResultWithRuns } from '../types.ts';
import {
	killProcessGroup,
	registerProcessGroup,
	unregisterProcessGroup,
} from '../benchmark/process-group.ts';
import {
	DEFAULT_MINIFIER_TIMEOUT,
	DEFAULT_STARTUP_TIMEOUT,
	runValidationWorker,
} from '../benchmark/run-benchmark.ts';
import { benchmarkAverage } from '../benchmark-all/benchmark.ts';
import { checkDeterminism, computeTimeStats, type DeterminismSample } from '../utils/stats.ts';
import type { CompareWorkerMessage } from './compare-worker.ts';
import { supportsSourcemap } from './sourcemap-minifiers.ts';

const compareWorkerPath = fileURLToPath(new URL('compare-worker.ts', import.meta.url));
const MAX_BUFFER_LENGTH = 64 * 1024;
const CLEANUP_GRACE_MS = 200;

const appendTail = (current: string, chunk: Buffer) => {
	const combined = current + chunk.toString('utf8');
	return combined.length > MAX_BUFFER_LENGTH
		? combined.slice(-MAX_BUFFER_LENGTH)
		: combined;
};

const waitForChildCleanup = (
	child: ChildProcess,
	pid: number | undefined,
) => new Promise<void>((resolve) => {
	if (child.connected) {
		child.disconnect();
	}
	if (child.exitCode !== null || child.signalCode !== null) {
		if (pid !== undefined) {
			killProcessGroup(pid);
			unregisterProcessGroup(pid);
		}
		resolve();
		return;
	}
	const done = () => {
		clearTimeout(graceTimer);
		if (pid !== undefined) {
			killProcessGroup(pid);
			unregisterProcessGroup(pid);
		}
		resolve();
	};
	const graceTimer = setTimeout(done, CLEANUP_GRACE_MS);
	child.once('exit', done);
});

type CompareWorkerSuccess = {
	samples: number[];
	minifiedBytes: number;
	outputHash: string;
	maxRSS: number;
	mapBytes?: number;
	mapGzipBytes?: number;
};

type CompareWorkerResult = CompareWorkerSuccess | BenchmarkError;

const runCompareWorker = (options: {
	artifact: string;
	minifierPath: string;
	instance?: string;
	runs: number;
	warmup: number;
	sourcemap?: boolean;
	outputPath?: string;
	minifierTimeout: number;
}): Promise<CompareWorkerResult> => new Promise((resolve) => {
	const args = [
		...process.execArgv,
		compareWorkerPath,
		'--artifact',
		options.artifact,
		'--minifier',
		options.minifierPath,
		'--runs',
		String(options.runs),
		'--warmup',
		String(options.warmup),
		...(options.instance ? ['--instance', options.instance] : []),
		...(options.sourcemap ? ['--sourcemap'] : []),
		...(options.outputPath ? ['--output', options.outputPath] : []),
	];

	const child = spawn(process.execPath, args, {
		detached: true,
		stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
		env: {
			...process.env,
			NO_COLOR: '1',
		},
	});

	const { pid } = child;
	if (pid !== undefined) {
		registerProcessGroup(pid);
	}

	let settled = false;
	let stdout = '';
	let stderr = '';
	let activeTimer: NodeJS.Timeout | undefined;

	const resetTimer = (timeoutMs: number, onTimeout: () => void) => {
		clearTimeout(activeTimer);
		activeTimer = setTimeout(onTimeout, timeoutMs);
	};

	const settleImmediate = (result: CompareWorkerResult) => {
		if (settled) {
			return;
		}
		settled = true;
		clearTimeout(activeTimer);
		if (pid !== undefined) {
			killProcessGroup(pid);
			unregisterProcessGroup(pid);
		}
		resolve(result);
	};

	const settleAfterCleanup = (result: CompareWorkerResult) => {
		if (settled) {
			return;
		}
		settled = true;
		clearTimeout(activeTimer);
		waitForChildCleanup(child, pid).then(
			() => resolve(result),
			() => resolve(result),
		);
	};

	child.stdout?.on('data', (chunk: Buffer) => {
		stdout = appendTail(stdout, chunk);
	});
	child.stderr?.on('data', (chunk: Buffer) => {
		stderr = appendTail(stderr, chunk);
	});

	resetTimer(DEFAULT_STARTUP_TIMEOUT, () => {
		settleImmediate({
			error: {
				stage: 'startup',
				message: `Compare worker startup timed out after ${DEFAULT_STARTUP_TIMEOUT}ms`,
			},
		});
	});

	child.on('message', (message: CompareWorkerMessage) => {
		if (settled || !message || typeof message !== 'object') {
			return;
		}
		if (message.type === 'iteration-start') {
			resetTimer(options.minifierTimeout, () => {
				settleImmediate({ error: { message: 'timeout' } });
			});
			if (child.connected) {
				child.send({ type: 'go' });
			}
			return;
		}
		if (message.type === 'iteration-end') {
			resetTimer(DEFAULT_STARTUP_TIMEOUT, () => {
				settleImmediate({
					error: {
						stage: 'output',
						message: `Compare worker output phase timed out after ${DEFAULT_STARTUP_TIMEOUT}ms`,
					},
				});
			});
			return;
		}
		if (message.type === 'done') {
			settleAfterCleanup({
				samples: message.samples,
				minifiedBytes: message.minifiedBytes,
				outputHash: message.outputHash,
				maxRSS: message.maxRSS,
				mapBytes: message.mapBytes,
				mapGzipBytes: message.mapGzipBytes,
			});
			return;
		}
		if (message.type === 'error') {
			settleAfterCleanup({ error: message.error });
		}
	});

	child.on('error', (error) => {
		settleImmediate({
			error: {
				message: `Failed to spawn compare worker: ${error.message}`,
			},
		});
	});

	child.on('exit', (code, signal) => {
		if (pid !== undefined) {
			killProcessGroup(pid);
			unregisterProcessGroup(pid);
		}
		if (!settled) {
			settled = true;
			clearTimeout(activeTimer);
			resolve({
				error: {
					message: `Compare worker exited unexpectedly (exit code: ${code}, signal: ${signal})\nstdout tail:\n${stdout.slice(-1000)}\nstderr tail:\n${stderr.slice(-1000)}`,
				},
			});
		}
	});
});

export type SourcemapComparisonResult = {
	supported: true;
	minifiedBytes: number;
	mapBytes: number;
	mapGzipBytes: number;
	medianTime: number;
	iqrTime: number;
	maxRSS: number;
	samples: number[];
} | {
	supported: false;
} | {
	supported: true;
	error: BenchmarkError['error'];
};

export type CompareEntryResult = {
	minifier: string;
	result: BenchmarkResultWithRuns;
	sourcemap?: SourcemapComparisonResult;
};

const runWarmBenchmark = async (options: {
	artifact: string;
	minifierPath: string;
	instance: string;
	runs: number;
	warmup: number;
	timeout: number;
	skipValidation: boolean;
}): Promise<BenchmarkResultWithRuns> => {
	const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'minification-compare-'));
	const outputPath = path.join(temporaryDirectory, 'minified.js');
	try {
		const workerResult = await runCompareWorker({
			artifact: options.artifact,
			minifierPath: options.minifierPath,
			instance: options.instance,
			runs: options.runs,
			warmup: options.warmup,
			outputPath,
			minifierTimeout: options.timeout,
		});
		if ('error' in workerResult) {
			return workerResult;
		}
		if (!options.skipValidation) {
			const validationError = await runValidationWorker({
				artifact: options.artifact,
				inputPath: outputPath,
			});
			if (validationError) {
				return validationError;
			}
		}
		const minifiedCode = await fs.readFile(outputPath, 'utf8');
		const stats = computeTimeStats(workerResult.samples);
		return {
			data: {
				minifiedBytes: workerResult.minifiedBytes,
				minzippedBytes: getGzipSize(minifiedCode),
				brotliBytes: getBrotliSize(minifiedCode),
				zstdBytes: getZstdSize(minifiedCode),
				time: stats.median,
				medianTime: stats.median,
				meanTime: stats.mean,
				iqrTime: stats.iqr,
				minTime: stats.min,
				maxTime: stats.max,
				samples: workerResult.samples,
				warmupRuns: options.warmup,
				maxRSS: workerResult.maxRSS,
				runs: options.runs,
			},
		};
	} finally {
		await fs.rm(temporaryDirectory, {
			recursive: true,
			force: true,
		});
	}
};

const runSourcemapCold = async (options: {
	artifact: string;
	minifierPath: string;
	instance: string;
	runs: number;
	warmup: number;
	timeout: number;
}): Promise<SourcemapComparisonResult> => {
	for (let index = 0; index < options.warmup; index += 1) {
		const warmupResult = await runCompareWorker({
			artifact: options.artifact,
			minifierPath: options.minifierPath,
			instance: options.instance,
			runs: 1,
			warmup: 0,
			sourcemap: true,
			minifierTimeout: options.timeout,
		});
		if ('error' in warmupResult) {
			return {
				supported: true,
				error: warmupResult.error,
			};
		}
	}

	const times: number[] = [];
	const determinismSamples: DeterminismSample[] = [];
	let minifiedBytes = 0;
	let mapBytes = 0;
	let mapGzipBytes = 0;
	let maxRSS = 0;

	for (let index = 0; index < options.runs; index += 1) {
		const result = await runCompareWorker({
			artifact: options.artifact,
			minifierPath: options.minifierPath,
			instance: options.instance,
			runs: 1,
			warmup: 0,
			sourcemap: true,
			minifierTimeout: options.timeout,
		});
		if ('error' in result) {
			return {
				supported: true,
				error: result.error,
			};
		}
		determinismSamples.push({
			minifiedBytes: result.minifiedBytes,
			outputHash: result.outputHash,
		});
		const determinismError = checkDeterminism(determinismSamples, options.runs);
		if (determinismError) {
			return {
				supported: true,
				error: determinismError.error,
			};
		}
		if (index === 0) {
			minifiedBytes = result.minifiedBytes;
			mapBytes = result.mapBytes ?? 0;
			mapGzipBytes = result.mapGzipBytes ?? 0;
		}
		maxRSS = Math.max(maxRSS, result.maxRSS);
		times.push(result.samples[0]);
	}

	const stats = computeTimeStats(times);
	return {
		supported: true,
		minifiedBytes,
		mapBytes,
		mapGzipBytes,
		medianTime: stats.median,
		iqrTime: stats.iqr,
		maxRSS,
		samples: times,
	};
};

const runSourcemapBenchmark = async (options: {
	artifact: string;
	minifierName: string;
	minifierPath: string;
	instance: string;
	runs: number;
	warmup: number;
	timeout: number;
	warm: boolean;
}): Promise<SourcemapComparisonResult> => {
	if (!supportsSourcemap(options.minifierName, options.instance)) {
		return { supported: false };
	}

	if (!options.warm) {
		return await runSourcemapCold(options);
	}

	const workerResult = await runCompareWorker({
		artifact: options.artifact,
		minifierPath: options.minifierPath,
		instance: options.instance,
		runs: options.runs,
		warmup: options.warmup,
		sourcemap: true,
		minifierTimeout: options.timeout,
	});
	if ('error' in workerResult) {
		return {
			supported: true,
			error: workerResult.error,
		};
	}
	const stats = computeTimeStats(workerResult.samples);
	return {
		supported: true,
		minifiedBytes: workerResult.minifiedBytes,
		mapBytes: workerResult.mapBytes ?? 0,
		mapGzipBytes: workerResult.mapGzipBytes ?? 0,
		medianTime: stats.median,
		iqrTime: stats.iqr,
		maxRSS: workerResult.maxRSS,
		samples: workerResult.samples,
	};
};

export const benchmarkCompareEntry = async (options: {
	artifact: string;
	minifierName: string;
	minifierLabel: string;
	minifierPath: string;
	instance: string;
	runs: number;
	warmup: number;
	timeout?: number;
	warm: boolean;
	sourcemap: boolean;
	skipValidation: boolean;
}): Promise<CompareEntryResult> => {
	const timeout = options.timeout ?? DEFAULT_MINIFIER_TIMEOUT;

	const result = options.warm
		? await runWarmBenchmark({
			artifact: options.artifact,
			minifierPath: options.minifierPath,
			instance: options.instance,
			runs: options.runs,
			warmup: options.warmup,
			timeout,
			skipValidation: options.skipValidation,
		})
		: await benchmarkAverage(
			options.artifact,
			options.minifierPath,
			options.instance,
			options.runs,
			{
				warmup: options.warmup,
				minifierTimeout: timeout,
				skipPostValidation: options.skipValidation,
			},
		);

	let sourcemapResult: SourcemapComparisonResult | undefined;
	if (options.sourcemap) {
		sourcemapResult = await runSourcemapBenchmark({
			artifact: options.artifact,
			minifierName: options.minifierName,
			minifierPath: options.minifierPath,
			instance: options.instance,
			runs: options.runs,
			warmup: options.warmup,
			timeout,
			warm: options.warm,
		});
	}

	return {
		minifier: options.minifierLabel,
		result,
		...(sourcemapResult ? { sourcemap: sourcemapResult } : {}),
	};
};

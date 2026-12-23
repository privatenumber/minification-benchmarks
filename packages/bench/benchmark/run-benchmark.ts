import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseJsonResult } from '@minification-benchmarks/utils/parse-json-result.ts';
import {
	getGzipSize,
	getBrotliSize,
	getZstdSize,
} from '@minification-benchmarks/utils/get-size.ts';
import type { BenchmarkError, BenchmarkResult } from '../types.ts';
import {
	killProcessGroup,
	registerProcessGroup,
	unregisterProcessGroup,
} from './process-group.ts';
import type { MinifyWorkerMessage } from './minify-worker.ts';

export const DEFAULT_MINIFIER_TIMEOUT = 10_000;
export const DEFAULT_VALIDATION_TIMEOUT = 60_000;
export const DEFAULT_STARTUP_TIMEOUT = 60_000;

const MAX_BUFFER_LENGTH = 64 * 1024;
const CLEANUP_GRACE_MS = 200;

const minifyWorkerPath = fileURLToPath(new URL('minify-worker.ts', import.meta.url));
const validateWorkerPath = fileURLToPath(new URL('validate-worker.ts', import.meta.url));

const appendTail = (current: string, chunk: Buffer) => {
	const combined = current + chunk.toString('utf8');
	return combined.length > MAX_BUFFER_LENGTH
		? combined.slice(-MAX_BUFFER_LENGTH)
		: combined;
};

const tailLines = (output: string) => output.split(/\r?\n/).slice(-20).join('\n');

const isBenchmarkErrorValue = (value: unknown): value is BenchmarkError => {
	if (!value || typeof value !== 'object' || !('error' in value) || 'data' in value) {
		return false;
	}
	const { error } = value as { error: unknown };
	if (!error || typeof error !== 'object') {
		return false;
	}
	const errorObject = error as Record<string, unknown>;
	return typeof errorObject.message === 'string'
		&& (errorObject.stage === undefined || typeof errorObject.stage === 'string');
};

const parseProcessError = (
	stderr: string,
	stdout: string,
	exitCode: number | null,
	signal: NodeJS.Signals | null,
	fallbackStage?: string,
): BenchmarkError => {
	try {
		return parseJsonResult(stderr, isBenchmarkErrorValue);
	} catch {
		const error: BenchmarkError['error'] = {
			message: `Worker process exited unexpectedly (exit code: ${exitCode}, signal: ${signal})\nstdout tail:\n${tailLines(stdout)}\nstderr tail:\n${tailLines(stderr)}`,
		};
		if (fallbackStage) {
			error.stage = fallbackStage;
		}
		return { error };
	}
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

export type MinifyWorkerSuccess = {
	time: number;
	minifiedBytes: number;
	outputHash: string;
	maxRSS: number;
};

export type MinifyWorkerResult = MinifyWorkerSuccess | BenchmarkError;

export type RunMinifierWorkerOptions = {
	artifact: string;
	minifier: string;
	instance?: string;
	outputPath?: string;
	minifierTimeout?: number;
	startupTimeout?: number;
	workerPath?: string;
	workerArgs?: string[];
};

const buildMinifyWorkerArgs = (options: RunMinifierWorkerOptions) => {
	if (options.workerArgs) {
		return options.workerArgs;
	}
	return [
		'--artifact',
		options.artifact,
		'--minifier',
		options.minifier,
		...(options.instance ? ['--instance', options.instance] : []),
		...(options.outputPath ? ['--output', options.outputPath] : []),
	];
};

export const runMinifierWorker = (
	options: RunMinifierWorkerOptions,
): Promise<MinifyWorkerResult> => new Promise((resolve) => {
	const minifierTimeout = options.minifierTimeout ?? DEFAULT_MINIFIER_TIMEOUT;
	const startupTimeout = options.startupTimeout ?? DEFAULT_STARTUP_TIMEOUT;
	const scriptPath = options.workerPath ?? minifyWorkerPath;
	const args = [...process.execArgv, scriptPath, ...buildMinifyWorkerArgs(options)];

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

	const settleImmediate = (result: MinifyWorkerResult) => {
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

	const settleAfterCleanup = (result: MinifyWorkerResult) => {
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

	// Startup timeout covers Node boot + artifact read + minifier module import.
	resetTimer(startupTimeout, () => {
		settleImmediate({
			error: {
				stage: 'startup',
				message: `Minifier worker startup timed out after ${startupTimeout}ms`,
			},
		});
	});

	child.on('message', (message: MinifyWorkerMessage) => {
		if (settled || !message || typeof message !== 'object') {
			return;
		}

		if (message.type === 'ready') {
			// Arm the strict minifier timeout only once the worker is ready to minify.
			resetTimer(minifierTimeout, () => {
				settleImmediate({ error: { message: 'timeout' } });
			});
			if (child.connected) {
				child.send({ type: 'start' });
			}
			return;
		}

		if (message.type === 'minified') {
			// Minification finished; switch back to the generous I/O timeout for hashing/writing.
			resetTimer(startupTimeout, () => {
				settleImmediate({
					error: {
						stage: 'output',
						message: `Minifier worker output write timed out after ${startupTimeout}ms`,
					},
				});
			});
			return;
		}

		if (message.type === 'done') {
			settleAfterCleanup({
				time: message.time,
				minifiedBytes: message.minifiedBytes,
				outputHash: message.outputHash,
				maxRSS: message.maxRSS,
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
				message: `Failed to spawn minifier worker: ${error.message}`,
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
			resolve(parseProcessError(stderr, stdout, code, signal));
		}
	});
});

export type RunValidationWorkerOptions = {
	artifact: string;
	inputPath?: string;
	validationTimeout?: number;
	workerPath?: string;
	workerArgs?: string[];
};

export const runValidationWorker = (
	options: RunValidationWorkerOptions,
): Promise<BenchmarkError | undefined> => new Promise((resolve) => {
	const validationTimeout = options.validationTimeout ?? DEFAULT_VALIDATION_TIMEOUT;
	const stage = options.inputPath === undefined ? 'pre-validation' : 'post-validation';
	const scriptPath = options.workerPath ?? validateWorkerPath;
	const args = [
		...process.execArgv,
		scriptPath,
		...(options.workerArgs ?? [
			'--artifact',
			options.artifact,
			...(options.inputPath === undefined ? [] : ['--input', options.inputPath]),
		]),
	];

	const child = spawn(process.execPath, args, {
		detached: true,
		stdio: ['ignore', 'pipe', 'pipe'],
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

	const settle = (result: BenchmarkError | undefined) => {
		if (settled) {
			return;
		}
		settled = true;
		clearTimeout(timer);
		if (pid !== undefined) {
			killProcessGroup(pid);
			unregisterProcessGroup(pid);
		}
		resolve(result);
	};

	child.stdout?.on('data', (chunk: Buffer) => {
		stdout = appendTail(stdout, chunk);
	});
	child.stderr?.on('data', (chunk: Buffer) => {
		stderr = appendTail(stderr, chunk);
	});

	const timer = setTimeout(() => {
		settle({
			error: {
				stage,
				message: `${stage} timed out after ${validationTimeout}ms`,
			},
		});
	}, validationTimeout);

	child.on('error', (error) => {
		settle({
			error: {
				stage,
				message: `Failed to spawn validation worker: ${error.message}`,
			},
		});
	});

	child.on('exit', (code, signal) => {
		if (code === 0) {
			settle(undefined);
			return;
		}
		settle(parseProcessError(stderr, stdout, code, signal, stage));
	});
});

export type RunSingleBenchmarkOptions = {
	artifact: string;
	minifier: string;
	instance?: string;
	skipPreValidation?: boolean;
	skipPostValidation?: boolean;
	minifierTimeout?: number;
	validationTimeout?: number;
	startupTimeout?: number;
	minifyWorkerPath?: string;
	minifyWorkerArgs?: string[];
	validateWorkerPath?: string;
	validateWorkerArgs?: string[];
};

export type SingleBenchmarkResult =
	| (BenchmarkResult & {
		code?: string;
		outputHash?: string;
	})
	| BenchmarkError;

export const runSingleBenchmark = async (
	options: RunSingleBenchmarkOptions,
): Promise<SingleBenchmarkResult> => {
	if (!options.skipPreValidation) {
		const preValidationError = await runValidationWorker({
			artifact: options.artifact,
			validationTimeout: options.validationTimeout,
			workerPath: options.validateWorkerPath,
			workerArgs: options.validateWorkerArgs,
		});
		if (preValidationError) {
			return preValidationError;
		}
	}

	const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'minification-bench-'));
	const outputPath = path.join(temporaryDirectory, 'minified.js');

	try {
		const minifyResult = await runMinifierWorker({
			artifact: options.artifact,
			minifier: options.minifier,
			instance: options.instance,
			outputPath,
			minifierTimeout: options.minifierTimeout,
			startupTimeout: options.startupTimeout,
			workerPath: options.minifyWorkerPath,
			workerArgs: options.minifyWorkerArgs,
		});
		if ('error' in minifyResult) {
			return minifyResult;
		}

		if (!options.skipPostValidation) {
			const postValidationError = await runValidationWorker({
				artifact: options.artifact,
				inputPath: outputPath,
				validationTimeout: options.validationTimeout,
				workerPath: options.validateWorkerPath,
				workerArgs: options.validateWorkerArgs,
			});
			if (postValidationError) {
				return postValidationError;
			}
		}

		const minifiedCode = await fs.readFile(outputPath, 'utf8');
		return {
			code: minifiedCode,
			outputHash: minifyResult.outputHash,
			data: {
				minifiedBytes: minifyResult.minifiedBytes,
				minzippedBytes: getGzipSize(minifiedCode),
				brotliBytes: getBrotliSize(minifiedCode),
				zstdBytes: getZstdSize(minifiedCode),
				time: minifyResult.time,
				maxRSS: minifyResult.maxRSS,
			},
		};
	} finally {
		await fs.rm(temporaryDirectory, {
			recursive: true,
			force: true,
		});
	}
};

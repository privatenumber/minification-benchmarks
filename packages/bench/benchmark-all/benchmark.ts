import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import spawn, { SubprocessError, type Result } from 'nano-spawn';
import { parseJsonResult } from '@minification-benchmarks/utils/parse-json-result.ts';
import { truncateDiagnostics } from '@minification-benchmarks/utils/truncate-diagnostics.ts';
import {
	getGzipSize,
	getBrotliSize,
	getZstdSize,
} from '@minification-benchmarks/utils/get-size.ts';
import type {
	BenchmarkError,
	BenchmarkResult,
	BenchmarkResultWithRuns,
} from '../types.ts';
import {
	killProcessGroup,
	registerProcessGroup,
	unregisterProcessGroup,
} from '../benchmark/process-group.ts';
import {
	DEFAULT_MINIFIER_TIMEOUT,
	runMinifierWorker,
	runValidationWorker,
	type MinifyWorkerResult,
} from '../benchmark/run-benchmark.ts';
import type { MinifyWorkerSuccess } from '../benchmark/worker.ts';
import { checkDeterminism, computeTimeStats, getPeakRss } from '../utils/stats.ts';

const isOptionalFiniteNumber = (value: unknown) => (
	value === undefined
	|| (typeof value === 'number' && Number.isFinite(value))
);

const isValidErrorResult = (value: Record<string, unknown>) => {
	if ('data' in value || !value.error || typeof value.error !== 'object') {
		return false;
	}
	const error = value.error as Record<string, unknown>;
	return typeof error.message === 'string'
		&& (error.stage === undefined || typeof error.stage === 'string');
};

const isValidDataResult = (value: Record<string, unknown>) => {
	if (!value.data || typeof value.data !== 'object') {
		return false;
	}
	const data = value.data as Record<string, unknown>;
	const requiredValid = [data.minifiedBytes, data.minzippedBytes, data.time]
		.every(number => typeof number === 'number' && Number.isFinite(number));
	if (!requiredValid) {
		return false;
	}
	return [data.brotliBytes, data.zstdBytes, data.maxRSS]
		.every(isOptionalFiniteNumber);
};

const isBenchmarkResult = (value: unknown): value is BenchmarkResult => {
	if (!value || typeof value !== 'object') {
		return false;
	}
	const record = value as Record<string, unknown>;
	return 'error' in record
		? isValidErrorResult(record)
		: isValidDataResult(record);
};

export const parseBenchmarkProcessResult = (
	minificationProcess: Result | SubprocessError,
): BenchmarkResult => {
	try {
		return parseJsonResult(
			minificationProcess instanceof SubprocessError
				? minificationProcess.stderr
				: minificationProcess.stdout,
			(value): value is BenchmarkResult => isBenchmarkResult(value)
				&& (!(minificationProcess instanceof SubprocessError) || 'error' in value),
		);
	} catch {
		const tail = (output: string) => output.split(/\r?\n/).slice(-20).join('\n');
		const exitCode = minificationProcess instanceof SubprocessError
			? minificationProcess.exitCode
			: 0;
		const signal = minificationProcess instanceof SubprocessError
			? minificationProcess.signalName
			: undefined;
		const cause = minificationProcess instanceof SubprocessError
			&& minificationProcess.cause instanceof Error
			? `\ncause: ${minificationProcess.cause.message}`
			: '';
		return {
			error: {
				message: truncateDiagnostics(`Failed to parse JSON result (exit code: ${exitCode}, signal: ${signal})${cause}\nstdout tail:\n${tail(minificationProcess.stdout)}\nstderr tail:\n${tail(minificationProcess.stderr)}`),
			},
		};
	}
};

export const runBenchmarkProcess = async (
	file: string,
	args: string[],
	timeout: number,
): Promise<BenchmarkResult> => {
	const subprocess = spawn(file, args, {
		detached: true,
		env: { NO_COLOR: '1' },
	});
	const resultPromise = subprocess.catch(error => error as SubprocessError);
	const child = await subprocess.nodeChildProcess.catch(() => undefined);
	if (!child) {
		return parseBenchmarkProcessResult(await resultPromise);
	}
	const pid = child.pid!;
	registerProcessGroup(pid);
	const settledResult = resultPromise.then((result) => {
		killProcessGroup(pid);
		unregisterProcessGroup(pid);
		return result;
	});
	settledResult.catch(() => {});
	let timer: NodeJS.Timeout;
	const timeoutResult = new Promise<BenchmarkResult>((resolve, reject) => {
		timer = setTimeout(() => {
			try {
				killProcessGroup(pid);
				unregisterProcessGroup(pid);
			} catch (error) {
				reject(error);
				return;
			}
			// Escaped descendants holding pipes can still delay the parent's exit.
			resolve({ error: { message: 'timeout' } });
		}, timeout);
	});
	try {
		return await Promise.race([settledResult.then(parseBenchmarkProcessResult), timeoutResult]);
	} finally {
		clearTimeout(timer!);
	}
};

const byteFormatter = new Intl.NumberFormat('en', {
	notation: 'compact',
	compactDisplay: 'short',
	minimumFractionDigits: 2,
	maximumFractionDigits: 2,
});

const formatTime = (ms: number) => {
	if (ms < 1000) {
		return `${Math.round(ms)}ms`;
	}
	return `${(ms / 1000).toFixed(1)}s`;
};

const formatSampleFailure = (
	errorResult: BenchmarkError,
	sampleLabel: string,
	priorSuccessCount: number,
): BenchmarkError => {
	if (errorResult.error.message === 'timeout') {
		// Preserve exact message === 'timeout' for downstream timeout detection.
		return {
			error: {
				...errorResult.error,
				failedSample: sampleLabel,
			},
		};
	}

	const message = priorSuccessCount > 0
		? `${sampleLabel} failed (after ${priorSuccessCount} succeeded): ${errorResult.error.message}`
		: errorResult.error.message;

	return {
		error: {
			...errorResult.error,
			message: truncateDiagnostics(message),
			failedSample: sampleLabel,
		},
	};
};

const formatErrorStatus = (
	sampleLabel: string,
	error: BenchmarkError['error'],
) => `${sampleLabel} - ${error.stage ? `[${error.stage}] ` : ''}${error.message}`;

export type BenchmarkAverageOptions = {
	setStatus?: (status: string) => void;
	warmup?: number;
	minifierTimeout?: number;
	validationTimeout?: number;
	startupTimeout?: number;
	skipPostValidation?: boolean;
	runWorker?: (context: {
		outputPath?: string;
		phase: 'warmup' | 'measured';
		sampleIndex: number;
	}) => Promise<MinifyWorkerResult>;
	runValidate?: (inputPath: string) => Promise<BenchmarkError | undefined>;
	readOutput?: (outputPath: string) => Promise<string>;
};

const runWarmupPhase = async (
	warmupRuns: number,
	setStatus: (status: string) => void,
	runWorker: NonNullable<BenchmarkAverageOptions['runWorker']>,
): Promise<BenchmarkError | undefined> => {
	for (let index = 0; index < warmupRuns; index += 1) {
		const sampleLabel = `warmup ${index + 1}/${warmupRuns}`;
		setStatus(sampleLabel);
		const warmupResult = await runWorker({
			phase: 'warmup',
			sampleIndex: index,
		});
		if ('error' in warmupResult) {
			const formatted = formatSampleFailure(warmupResult, sampleLabel, 0);
			setStatus(formatErrorStatus(sampleLabel, formatted.error));
			return formatted;
		}
	}
	return undefined;
};

type MeasuredSampleRunOptions = {
	sampleSize: number;
	outputPath: string;
	skipPostValidation: boolean;
	setStatus: (status: string) => void;
	runWorker: NonNullable<BenchmarkAverageOptions['runWorker']>;
	runValidate: NonNullable<BenchmarkAverageOptions['runValidate']>;
	readOutput: NonNullable<BenchmarkAverageOptions['readOutput']>;
};

const runMeasuredSamples = async (
	options: MeasuredSampleRunOptions,
): Promise<{
	samples: MinifyWorkerSuccess[];
	minzippedBytes: number;
	brotliBytes: number;
	zstdBytes: number;
} | BenchmarkError> => {
	const samples: MinifyWorkerSuccess[] = [];
	let minzippedBytes = 0;
	let brotliBytes = 0;
	let zstdBytes = 0;

	for (let index = 0; index < options.sampleSize; index += 1) {
		const sampleLabel = `sample ${index + 1}/${options.sampleSize}`;
		options.setStatus(`${index + 1}/${options.sampleSize}`);

		const workerResult = await options.runWorker({
			outputPath: index === 0 ? options.outputPath : undefined,
			phase: 'measured',
			sampleIndex: index,
		});

		if ('error' in workerResult) {
			const formatted = formatSampleFailure(workerResult, sampleLabel, index);
			options.setStatus(formatErrorStatus(sampleLabel, formatted.error));
			return formatted;
		}

		if (index === 0) {
			if (!options.skipPostValidation) {
				const validationError = await options.runValidate(options.outputPath);
				if (validationError) {
					const formatted = formatSampleFailure(validationError, sampleLabel, 0);
					options.setStatus(formatErrorStatus(sampleLabel, formatted.error));
					return formatted;
				}
			}

			const minifiedCode = await options.readOutput(options.outputPath);
			minzippedBytes = getGzipSize(minifiedCode);
			brotliBytes = getBrotliSize(minifiedCode);
			zstdBytes = getZstdSize(minifiedCode);
		}

		samples.push(workerResult);

		const determinismError = checkDeterminism(samples, options.sampleSize);
		if (determinismError) {
			options.setStatus(formatErrorStatus(sampleLabel, determinismError.error));
			return determinismError;
		}

		const runningMedian = computeTimeStats(samples.map(sample => sample.time)).median;
		options.setStatus(
			`${byteFormatter.format(workerResult.minifiedBytes)} → ${byteFormatter.format(minzippedBytes)} gzip, ${formatTime(runningMedian)}`,
		);
	}

	return {
		samples,
		minzippedBytes,
		brotliBytes,
		zstdBytes,
	};
};

const buildBenchmarkSuccess = (
	measured: {
		samples: MinifyWorkerSuccess[];
		minzippedBytes: number;
		brotliBytes: number;
		zstdBytes: number;
	},
	sampleSize: number,
	warmupRuns: number,
): BenchmarkResultWithRuns => {
	const times = measured.samples.map(sample => sample.time);
	const stats = computeTimeStats(times);

	return {
		data: {
			minifiedBytes: measured.samples[0].minifiedBytes,
			minzippedBytes: measured.minzippedBytes,
			brotliBytes: measured.brotliBytes,
			zstdBytes: measured.zstdBytes,
			time: stats.median,
			medianTime: stats.median,
			meanTime: stats.mean,
			iqrTime: stats.iqr,
			minTime: stats.min,
			maxTime: stats.max,
			samples: times,
			warmupRuns,
			maxRSS: getPeakRss(measured.samples),
			runs: sampleSize,
		},
	};
};

const resolveBenchmarkRunners = (
	artifact: string,
	minifier: string,
	minifierInstance: string | undefined,
	options: BenchmarkAverageOptions,
) => {
	const minifierTimeout = options.minifierTimeout ?? DEFAULT_MINIFIER_TIMEOUT;
	return {
		setStatus: options.setStatus ?? (() => {}),
		warmupRuns: options.warmup ?? 0,
		runWorker: options.runWorker ?? (({ outputPath }) => runMinifierWorker({
			artifact,
			minifier,
			instance: minifierInstance,
			outputPath,
			minifierTimeout,
			startupTimeout: options.startupTimeout,
		})),
		runValidate: options.runValidate ?? (inputPath => runValidationWorker({
			artifact,
			inputPath,
			validationTimeout: options.validationTimeout,
		})),
		readOutput: options.readOutput ?? (outputPath => fs.readFile(outputPath, 'utf8')),
	};
};

export const benchmarkAverage = async (
	artifact: string,
	minifier: string,
	minifierInstance: string | undefined,
	sampleSize: number,
	options: BenchmarkAverageOptions = {},
): Promise<BenchmarkResultWithRuns> => {
	const {
		setStatus,
		warmupRuns,
		runWorker,
		runValidate,
		readOutput,
	} = resolveBenchmarkRunners(artifact, minifier, minifierInstance, options);

	const warmupError = await runWarmupPhase(warmupRuns, setStatus, runWorker);
	if (warmupError) {
		return warmupError;
	}

	const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'minification-bench-'));
	const outputPath = path.join(temporaryDirectory, 'minified.js');

	try {
		const measured = await runMeasuredSamples({
			sampleSize,
			outputPath,
			skipPostValidation: Boolean(options.skipPostValidation),
			setStatus,
			runWorker,
			runValidate,
			readOutput,
		});
		if ('error' in measured) {
			return measured;
		}

		return buildBenchmarkSuccess(measured, sampleSize, warmupRuns);
	} finally {
		await fs.rm(temporaryDirectory, {
			recursive: true,
			force: true,
		});
	}
};

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import spawn, { SubprocessError, type Result } from 'nano-spawn';
import { parseJsonResult } from '@minification-benchmarks/utils/parse-json-result.ts';
import type {
	BenchmarkError,
	BenchmarkResult,
	BenchmarkResultSuccess,
	BenchmarkResultWithRuns,
} from '../types.ts';

const benchmarkCliPath = path.join(import.meta.dirname, '../benchmark/cli.ts');
const activeProcesses = new Set<number>();

const killProcessGroup = (pid: number) => {
	try {
		process.kill(-pid, 'SIGKILL');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
			throw error;
		}
	}
};

process.on('exit', () => {
	for (const pid of activeProcesses) {
		killProcessGroup(pid);
	}
});
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

const isBenchmarkResult = (value: unknown): value is BenchmarkResult => {
	if (!value || typeof value !== 'object') {
		return false;
	}
	if ('error' in value) {
		return !('data' in value) && value.error !== null && typeof value.error === 'object'
			&& 'message' in value.error && typeof value.error.message === 'string'
			&& (!('stage' in value.error) || typeof value.error.stage === 'string');
	}
	if (!('data' in value) || value.data === null || typeof value.data !== 'object') {
		return false;
	}
	const data = value.data as Record<string, unknown>;
	return [data.minifiedBytes, data.minzippedBytes, data.time]
		.every(number => typeof number === 'number' && Number.isFinite(number));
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
				message: `Failed to parse JSON result (exit code: ${exitCode}, signal: ${signal})${cause}\nstdout tail:\n${tail(minificationProcess.stdout)}\nstderr tail:\n${tail(minificationProcess.stderr)}`,
			},
		};
	}
};

const spawnWithTimeout = async (
	file: string,
	args: string[],
	timeout: number,
) => {
	const subprocess = spawn(file, args, {
		detached: true,
		env: { NO_COLOR: '1' },
	});
	const resultPromise = subprocess.catch(error => error as SubprocessError);
	const child = await subprocess.nodeChildProcess.catch(() => undefined);
	if (!child) {
		return resultPromise;
	}
	const pid = child.pid!;
	activeProcesses.add(pid);
	const settledResult = resultPromise.then((result) => {
		killProcessGroup(pid);
		activeProcesses.delete(pid);
		return result;
	});

	const { promise: deadline, resolve, reject } = Promise.withResolvers<undefined>();
	using cleanup = new DisposableStack();
	const timer = setTimeout(() => {
		try {
			killProcessGroup(pid);
		} catch (error) {
			reject(error);
			return;
		}
		// Escaped descendants holding pipes can still delay the parent's exit.
		resolve(undefined);
	}, timeout);
	cleanup.defer(() => clearTimeout(timer));
	return await Promise.race([settledResult, deadline]);
};

export const runBenchmarkProcess = async (
	file: string,
	args: string[],
	timeout: number,
): Promise<BenchmarkResult> => {
	const result = await spawnWithTimeout(file, args, timeout);
	return result ? parseBenchmarkProcessResult(result) : { error: { message: 'timeout' } };
};

export const runValidation = async (
	artifact: string,
	inputPath?: string,
	timeout = 60_000,
): Promise<BenchmarkError | undefined> => {
	const result = await spawnWithTimeout(process.execPath, [
		...process.execArgv,
		benchmarkCliPath,
		'--artifact',
		artifact,
		'--validate',
		...(inputPath === undefined ? [] : ['--input', inputPath]),
	], timeout);
	if (!result) {
		return {
			error: {
				message: 'timeout',
				stage: inputPath === undefined ? 'pre-validation' : 'post-validation',
			},
		};
	}
	if (result instanceof SubprocessError) {
		const failure = parseBenchmarkProcessResult(result);
		if ('error' in failure) {
			return failure;
		}
	}
};

const benchmark = async (
	artifact: string,
	minifier: string,
	minifierInstance: string | undefined,
	outputPath: string | undefined,
): Promise<BenchmarkResult> => runBenchmarkProcess(
	process.execPath,
	[
		...process.execArgv,
		benchmarkCliPath,
		'--artifact',
		artifact,
		'--minifier',
		minifier,
		'--skip-validation',
		...(outputPath === undefined ? [] : ['--output', outputPath]),
		// e.g. "no-compress"
		...(
			minifierInstance
				? [
					'--instance',
					minifierInstance,
				]
				: []
		),
	],
	10_000,
);

export const getMedian = (numbers: number[]) => {
	const sorted = numbers.toSorted((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 0
		? (sorted[middle - 1] + sorted[middle]) / 2
		: sorted[middle];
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

export const benchmarkMinifier = async (
	artifact: string,
	minifier: string,
	minifierInstance: string | undefined,
	sampleSize: number,
	setStatus: (status: string) => void,
): Promise<BenchmarkResultWithRuns> => {
	const outputPath = path.join(os.tmpdir(), `minification-benchmarks-${process.pid}-${crypto.randomUUID()}.js`);
	await using cleanup = new AsyncDisposableStack();
	cleanup.defer(() => fs.rm(outputPath, { force: true }));

	const results: BenchmarkResultSuccess[] = [];
	for (let i = 0; i < sampleSize; i += 1) {
		setStatus(`${i + 1}/${sampleSize}`);
		const result = await benchmark(
			artifact,
			minifier,
			minifierInstance,
			i === 0 ? outputPath : undefined,
		);

		if ('error' in result) {
			setStatus(`${i + 1}/${sampleSize} — ${result.error.message}`);
			return result;
		}

		if (i === 0) {
			const postError = await runValidation(artifact, outputPath);
			if (postError) {
				setStatus(`${i + 1}/${sampleSize} — ${postError.error.message}`);
				return postError;
			}
		}

		results.push(result);

		const medianTime = getMedian(results.map(r => r.data.time));
		setStatus(`${byteFormatter.format(result.data.minifiedBytes)} → ${byteFormatter.format(result.data.minzippedBytes)} gzip, ${formatTime(medianTime)}`);
	}

	return {
		data: {
			...results[0].data,
			time: getMedian(results.map(({ data: result }) => result.time)),
			runs: sampleSize,
		},
	};
};

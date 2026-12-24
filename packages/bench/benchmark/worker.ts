import assert from 'node:assert';
import { once } from 'node:events';
import { getMinifier, type MinifierLoaded, type MinifySubject } from '@minification-benchmarks/minifiers';
import { loadArtifact } from '@minification-benchmarks/artifacts';
import type { BenchmarkError } from '../types.ts';
import { formatBenchmarkError } from './log.ts';

type WorkerOutput = {
	minifiedBytes: number;
	outputHash: string;
	maxRSS?: number;
};

export type MinifyWorkerSuccess = WorkerOutput & { time: number };
export type CompareWorkerSuccess = WorkerOutput & {
	samples: number[];
	mapBytes?: number;
	mapGzipBytes?: number;
};

export type WorkerMessage<Result> =
	| { type: 'ready' }
	| {
		type: 'minified';
		time: number;
	}
	| ({ type: 'done' } & Result)
	| ({ type: 'error' } & BenchmarkError);

const sendMessage = (
	message: WorkerMessage<MinifyWorkerSuccess | CompareWorkerSuccess>,
) => new Promise<void>((resolve, reject) => {
	if (!process.send) {
		resolve();
		return;
	}
	process.send(message, undefined, undefined, (error) => {
		if (error) {
			reject(error);
			return;
		}
		resolve();
	});
});

type IterationOutput = {
	code: string;
	map?: string;
};

export const runIteration = async (
	execute: () => Promise<IterationOutput>,
) => {
	if (process.send) {
		const startSignal = once(process, 'message');
		await sendMessage({ type: 'ready' });
		const [message] = await startSignal;
		assert.equal(message.type, 'start');
	}

	const startTime = process.hrtime.bigint();
	let result: IterationOutput;
	let time: number;
	try {
		result = await execute();
	} finally {
		// Disarm the parent's minification timeout before cleanup, even on failure.
		time = Number(process.hrtime.bigint() - startTime) / 1e6;
		await sendMessage({
			type: 'minified',
			time,
		});
	}
	if (result.code === '') {
		throw new Error('Empty output');
	}
	return {
		...result,
		time,
	};
};

type WorkerFlags = {
	artifact?: string;
	minifier?: string;
	instance?: string;
};

type WorkerTask<Result> = (context: {
	minifier: MinifierLoaded;
	instance: string;
	input: MinifySubject;
}) => Promise<Result | BenchmarkError>;

const measure = async <Result extends WorkerOutput>(
	flags: WorkerFlags,
	task: WorkerTask<Result>,
) => {
	assert.ok(flags.artifact, 'Artifact must be passed in');
	assert.ok(flags.minifier, 'Minifier must be passed in');
	const [artifact, minifier] = await Promise.all([
		loadArtifact(flags.artifact),
		getMinifier(flags.minifier),
	]);
	const available = Object.keys(minifier.instances);
	const instance = flags.instance ?? (available.length === 1 ? available[0] : undefined);
	assert.ok(instance, 'Minifier has multiple instances. Specify via --instance');
	assert.ok(Object.hasOwn(minifier.instances, instance), `Unknown minifier instance "${instance}". Available instances: ${available.join(', ')}`);

	// One service lifetime per worker, shared by all warmup and measured iterations.
	await minifier.setup?.();
	try {
		const result = await task({
			minifier,
			instance,
			input: {
				code: artifact.code,
				filePath: artifact.fullFilePath,
				format: artifact.format,
			},
		});
		if (!('error' in result) && minifier.executionModel === 'in-process') {
			result.maxRSS = process.resourceUsage().maxRSS;
		}
		return result;
	} finally {
		await minifier.teardown?.();
	}
};

export const runWorker = async <Result extends MinifyWorkerSuccess | CompareWorkerSuccess>(
	flags: WorkerFlags,
	task: WorkerTask<Result>,
) => {
	process.env.NO_COLOR = '1';
	const result = await measure(flags, task).catch((error: unknown) => ({
		error: formatBenchmarkError(error, 'minification'),
	}));
	if ('error' in result) {
		await sendMessage({
			type: 'error',
			error: result.error,
		});
		process.exit(1);
	}
	await sendMessage({
		type: 'done',
		...result,
	});
	process.exit(0);
};

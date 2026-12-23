import fs from 'node:fs/promises';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { cli } from 'cleye';
import { getMinifier, type MinifierFunction } from '@minification-benchmarks/minifiers';
import { loadArtifact } from '@minification-benchmarks/artifacts';
import { getSize, getGzipSize } from '@minification-benchmarks/utils/get-size.ts';
import type { BenchmarkError } from '../types.ts';
import { formatBenchmarkError } from '../benchmark/log.ts';
import { checkDeterminism, type DeterminismSample } from '../utils/stats.ts';
import { minifyWithSourcemap } from './sourcemap-minifiers.ts';

process.env.NO_COLOR = '1';

export type CompareWorkerMessage =
	| { type: 'iteration-start' }
	| {
		type: 'iteration-end';
		time: number;
	}
	| {
		type: 'done';
		samples: number[];
		minifiedBytes: number;
		outputHash: string;
		maxRSS: number;
		mapBytes?: number;
		mapGzipBytes?: number;
	}
	| {
		type: 'error';
		error: BenchmarkError['error'];
	};

const sendMessage = (message: CompareWorkerMessage) => new Promise<void>((resolve, reject) => {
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

const waitForGo = () => new Promise<void>((resolve) => {
	if (!process.send) {
		resolve();
		return;
	}
	const onMessage = (message: unknown) => {
		if (
			message
			&& typeof message === 'object'
			&& 'type' in message
			&& message.type === 'go'
		) {
			process.off('message', onMessage);
			resolve();
		}
	};
	process.on('message', onMessage);
});

const resolveInstance = (
	instances: Record<string, MinifierFunction>,
	instanceName?: string,
) => {
	const available = Object.keys(instances);
	if (instanceName !== undefined && !Object.hasOwn(instances, instanceName)) {
		throw new Error(`Unknown minifier instance "${instanceName}". Available instances: ${available.join(', ')}`);
	}
	if (available.length === 1) {
		return {
			name: available[0],
			run: instances[available[0]],
		};
	}
	assert.ok(instanceName, 'Minifier has multiple instances. Specify via --instance');
	return {
		name: instanceName,
		run: instances[instanceName],
	};
};

const argv = cli({
	name: 'compare-worker',
	flags: {
		artifact: {
			type: String,
			alias: 'a',
		},
		minifier: {
			type: String,
			alias: 'm',
		},
		instance: {
			type: String,
			alias: 'i',
		},
		runs: {
			type: Number,
			default: 1,
		},
		warmup: {
			type: Number,
			default: 0,
		},
		sourcemap: {
			type: Boolean,
			default: false,
		},
		output: {
			type: String,
			alias: 'o',
		},
	},
});

const runIteration = async (
	execute: () => Promise<{
		code: string;
		map?: string;
	}>,
) => {
	const go = waitForGo();
	await sendMessage({ type: 'iteration-start' });
	await go;

	const startTime = process.hrtime.bigint();
	const result = await execute();
	if (result.code === '') {
		throw new Error('Empty output');
	}
	const time = Number(process.hrtime.bigint() - startTime) / 1e6;
	await sendMessage({
		type: 'iteration-end',
		time,
	});
	return {
		...result,
		time,
	};
};

const main = async () => {
	const {
		artifact: artifactName,
		minifier: minifierPath,
		instance: instanceName,
		runs,
		warmup,
		sourcemap,
		output: outputPath,
	} = argv.flags;

	assert.ok(artifactName, 'Artifact must be passed in');
	assert.ok(minifierPath, 'Minifier must be passed in');

	const [artifact, minifier] = await Promise.all([
		loadArtifact(artifactName),
		getMinifier(minifierPath),
	]);
	const resolved = resolveInstance(minifier.instances, instanceName);

	const execute = sourcemap
		? () => minifyWithSourcemap(minifier.name, resolved.name, {
			code: artifact.code,
			filePath: artifact.fullFilePath,
		})
		: async () => ({
			code: await resolved.run({
				code: artifact.code,
				filePath: artifact.fullFilePath,
			}),
		});

	for (let index = 0; index < warmup; index += 1) {
		await runIteration(execute);
	}

	const times: number[] = [];
	const determinismSamples: DeterminismSample[] = [];
	let mapBytes: number | undefined;
	let mapGzipBytes: number | undefined;
	let outputHash = '';
	let minifiedBytes = 0;

	for (let index = 0; index < runs; index += 1) {
		const iteration = await runIteration(execute);
		const currentBytes = getSize(iteration.code);
		const currentHash = crypto.createHash('sha256')
			.update(iteration.code, 'utf8')
			.digest('hex');

		determinismSamples.push({
			minifiedBytes: currentBytes,
			outputHash: currentHash,
		});
		const determinismError = checkDeterminism(determinismSamples, runs);
		if (determinismError) {
			await sendMessage({
				type: 'error',
				error: determinismError.error,
			});
			process.exit(1);
		}

		if (index === 0) {
			minifiedBytes = currentBytes;
			outputHash = currentHash;
			if (iteration.map !== undefined) {
				mapBytes = getSize(iteration.map);
				mapGzipBytes = getGzipSize(iteration.map);
			}
			if (outputPath) {
				await fs.writeFile(outputPath, iteration.code, 'utf8');
			}
		}

		times.push(iteration.time);
	}

	const { maxRSS } = process.resourceUsage();
	await sendMessage({
		type: 'done',
		samples: times,
		minifiedBytes,
		outputHash,
		maxRSS,
		mapBytes,
		mapGzipBytes,
	});
	process.exit(0);
};

try {
	await main();
} catch (error) {
	try {
		await sendMessage({
			type: 'error',
			error: formatBenchmarkError(error, 'minification'),
		});
	} catch {
		// IPC channel may already be closed during abnormal termination.
	}
	process.exit(1);
}

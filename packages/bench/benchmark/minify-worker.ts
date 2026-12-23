import fs from 'node:fs/promises';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { cli } from 'cleye';
import { getMinifier, type MinifierFunction } from '@minification-benchmarks/minifiers';
import { loadArtifact } from '@minification-benchmarks/artifacts';
import { getSize } from '@minification-benchmarks/utils/get-size.ts';
import type { BenchmarkError } from '../types.ts';
import { formatBenchmarkError } from './log.ts';

process.env.NO_COLOR = '1';

export type MinifyWorkerParentMessage = {
	type: 'start';
};

export type MinifyWorkerMessage =
	| { type: 'ready' }
	| {
		type: 'minified';
		time: number;
	}
	| {
		type: 'done';
		time: number;
		minifiedBytes: number;
		outputHash: string;
		maxRSS: number;
	}
	| {
		type: 'error';
		error: BenchmarkError['error'];
	};

const sendMessage = (message: MinifyWorkerMessage) => new Promise<void>((resolve, reject) => {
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

const waitForStart = () => new Promise<void>((resolve) => {
	if (!process.send) {
		resolve();
		return;
	}
	const onMessage = (message: unknown) => {
		if (
			message
			&& typeof message === 'object'
			&& 'type' in message
			&& message.type === 'start'
		) {
			process.off('message', onMessage);
			resolve();
		}
	};
	process.on('message', onMessage);
});

const resolveMinifierInstance = (
	instances: Record<string, MinifierFunction>,
	instanceName?: string,
) => {
	const availableInstances = Object.keys(instances);
	if (instanceName !== undefined && !Object.hasOwn(instances, instanceName)) {
		throw new Error(`Unknown minifier instance "${instanceName}". Available instances: ${availableInstances.join(', ')}`);
	}
	if (availableInstances.length === 1) {
		return instances[availableInstances[0]];
	}
	assert.ok(instanceName, 'Minifier has multiple instances. Specify via --instance');
	return instances[instanceName];
};

const argv = cli({
	name: 'minify-worker',
	flags: {
		minifier: {
			type: String,
			alias: 'm',
		},
		instance: {
			type: String,
			alias: 'i',
		},
		artifact: {
			type: String,
			alias: 'a',
		},
		output: {
			type: String,
			alias: 'o',
		},
	},
});

const main = async () => {
	const {
		minifier: minifierName,
		instance: minifierInstanceName,
		artifact: artifactName,
		output: outputPath,
	} = argv.flags;

	assert.ok(artifactName, 'Artifact must be passed in');
	assert.ok(minifierName, 'Minifier must be passed in');

	// Load artifact and minifier before signaling ready so Node boot, file I/O,
	// and module loading are not charged against the minifier's timeout budget.
	const [artifact, minifier] = await Promise.all([
		loadArtifact(artifactName),
		getMinifier(minifierName),
	]);
	const minifierInstance = resolveMinifierInstance(minifier.instances, minifierInstanceName);

	const startSignal = waitForStart();
	await sendMessage({ type: 'ready' });
	await startSignal;

	const startTime = process.hrtime.bigint();
	let minifiedCode: string;
	try {
		minifiedCode = await minifierInstance({
			code: artifact.code,
			filePath: artifact.fullFilePath,
		});
		if (minifiedCode === '') {
			throw new Error('Empty output');
		}
	} catch (error) {
		await sendMessage({
			type: 'error',
			error: formatBenchmarkError(error, 'minification'),
		});
		process.exit(1);
	}

	const time = Number(process.hrtime.bigint() - startTime) / 1e6;
	await sendMessage({
		type: 'minified',
		time,
	});

	const minifiedBytes = getSize(minifiedCode);
	const outputHash = crypto.createHash('sha256')
		.update(minifiedCode, 'utf8')
		.digest('hex');

	if (outputPath) {
		await fs.writeFile(outputPath, minifiedCode, 'utf8');
	}

	const { maxRSS } = process.resourceUsage();
	await sendMessage({
		type: 'done',
		time,
		minifiedBytes,
		outputHash,
		maxRSS,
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

import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { cli } from 'cleye';
import { getSize, getGzipSize } from '@minification-benchmarks/utils/get-size.ts';
import { runIteration, runWorker, type CompareWorkerSuccess } from '../benchmark/worker.ts';
import { checkDeterminism, type DeterminismSample } from '../utils/stats.ts';
import { minifyWithSourcemap } from './sourcemap-minifiers.ts';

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

await runWorker<CompareWorkerSuccess>(argv.flags, async ({ minifier, instance, input }) => {
	const {
		runs,
		warmup,
		sourcemap,
		output,
	} = argv.flags;
	const minify = minifier.instances[instance];
	const execute = sourcemap
		? () => minifyWithSourcemap(minifier.name, instance, input)
		: async () => ({ code: await minify(input) });

	for (let index = 0; index < warmup; index += 1) {
		await runIteration(execute);
	}

	const samples: number[] = [];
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
			return determinismError;
		}

		if (index === 0) {
			minifiedBytes = currentBytes;
			outputHash = currentHash;
			if (iteration.map !== undefined) {
				mapBytes = getSize(iteration.map);
				mapGzipBytes = getGzipSize(iteration.map);
			}
			if (output) {
				await fs.writeFile(output, iteration.code, 'utf8');
			}
		}

		samples.push(iteration.time);
	}

	return {
		samples,
		minifiedBytes,
		outputHash,
		mapBytes,
		mapGzipBytes,
	};
});

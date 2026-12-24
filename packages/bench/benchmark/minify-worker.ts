import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { cli } from 'cleye';
import { getSize } from '@minification-benchmarks/utils/get-size.ts';
import { runIteration, runWorker, type MinifyWorkerSuccess } from './worker.ts';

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

await runWorker<MinifyWorkerSuccess>(argv.flags, async ({ minifier, instance, input }) => {
	const minify = minifier.instances[instance];
	const { code, time } = await runIteration(async () => ({ code: await minify(input) }));
	if (argv.flags.output) {
		await fs.writeFile(argv.flags.output, code, 'utf8');
	}
	return {
		time,
		minifiedBytes: getSize(code),
		outputHash: crypto.createHash('sha256').update(code, 'utf8').digest('hex'),
	};
});

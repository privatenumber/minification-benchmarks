import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert';
import { cli } from 'cleye';
import { getMinifier } from '@minification-benchmarks/minifiers';
import { logResult } from './log.ts';
import {
	DEFAULT_MINIFIER_TIMEOUT,
	runSingleBenchmark,
} from './run-benchmark.ts';

// In case 'node:assert' is used by the artifact tests
process.env.NO_COLOR = '1';

const argv = cli({
	name: 'benchmark',

	flags: {
		minifier: {
			type: String,
			alias: 'm',
			description: 'Minifier name from lib/minifiers',
		},

		instance: {
			type: String,
			alias: 'i',
			description: 'Minifier instance',
		},

		artifact: {
			type: String,
			alias: 'a',
			description: 'Artifact name from lib/artifacts',
		},

		save: {
			type: Boolean,
			alias: 's',
			description: 'Save minified code',
		},

		skipPreValidation: {
			type: Boolean,
			default: false,
			description: 'Skip pre-validation of the unminified artifact',
		},

		timeout: {
			type: Number,
			alias: 't',
			default: DEFAULT_MINIFIER_TIMEOUT,
			description: 'Minification timeout in milliseconds',
		},
	},
});

const {
	minifier: minifierName,
	instance: minifierInstanceName,
	artifact: artifactName,
	save,
	skipPreValidation,
	timeout,
} = argv.flags;

assert.ok(artifactName, 'Artifact must be passed in');
assert.ok(minifierName, 'Minifier must be passed in');
assert.ok(Number.isInteger(timeout) && timeout > 0, '--timeout must be a positive integer');

const result = await runSingleBenchmark({
	artifact: artifactName,
	minifier: minifierName,
	instance: minifierInstanceName,
	skipPreValidation,
	minifierTimeout: timeout,
});

if ('error' in result) {
	// eslint-disable-next-line no-console
	console.error(`\n${JSON.stringify(result)}`);
	process.exit(1);
}

logResult({
	code: result.code ?? '',
	time: result.data.time,
	minifiedBytes: result.data.minifiedBytes,
	minzippedBytes: result.data.minzippedBytes,
	brotliBytes: result.data.brotliBytes,
	zstdBytes: result.data.zstdBytes,
	maxRSS: result.data.maxRSS,
});

if (save && result.code !== undefined) {
	const minifier = await getMinifier(minifierName);
	const saveToDirectory = path.join('results', artifactName, minifier.name);
	const saveTo = path.join(saveToDirectory, `${Date.now()}.js`);

	await fs.mkdir(saveToDirectory, { recursive: true });
	await fs.writeFile(saveTo, result.code);
}

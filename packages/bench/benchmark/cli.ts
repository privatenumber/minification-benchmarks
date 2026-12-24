import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert';
import { cli } from 'cleye';
import {
	getMinifier,
	measureMinifier,
	type MinifierFunction,
	type MinifierLoaded,
} from '@minification-benchmarks/minifiers';
import { loadArtifact } from '@minification-benchmarks/artifacts';
import { logResult, logError } from './log.ts';
import type { Minified } from './types.ts';

// In case 'node:assert' is used by the artifact tests
process.env.NO_COLOR = '1';

const runMinifier = async (
	minifier: MinifierLoaded,
	minifierInstance: MinifierFunction,
	code: string,
	filePath: string,
): Promise<Minified> => {
	try {
		return await measureMinifier(minifier, minifierInstance, {
			code,
			filePath,
		});
	} catch (error) {
		return logError(error, 'minification');
	}
};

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

		skipValidation: {
			type: Boolean,
			description: 'Skip pre-validation and post-validation',
		},

		output: {
			type: String,
			description: 'Write minified code to this path',
		},

		validate: {
			type: Boolean,
			description: 'Validate without minifying',
		},

		input: {
			type: String,
			description: 'Code to validate instead of the original artifact',
		},

		save: {
			type: Boolean,
			alias: 's',
			description: 'Save minified code',
		},
	},
});

const {
	minifier: minifierName,
	artifact: artifactName,
	skipValidation,
	output,
	validate,
	input,
	save,
} = argv.flags;

assert.ok(artifactName, 'Artifact must be passed in');
const artifact = await loadArtifact(artifactName);

if (validate) {
	try {
		await artifact.validate(input === undefined ? undefined : await fs.readFile(input, 'utf8'));
	} catch (error) {
		logError(error, input === undefined ? 'pre-validation' : 'post-validation');
	}
	process.exit(0);
}

assert.ok(minifierName, 'Minifier must be passed in');
const minifier = await getMinifier(minifierName);

const minifierInstanceName = argv.flags.instance;

const minifierInstances = Object.keys(minifier.instances);
if (
	minifierInstanceName !== undefined
	&& !Object.hasOwn(minifier.instances, minifierInstanceName)
) {
	throw new Error(`Unknown minifier instance "${minifierInstanceName}". Available instances: ${minifierInstances.join(', ')}`);
}
let minifierInstance: MinifierFunction;
if (minifierInstances.length === 1) {
	minifierInstance = minifier.instances[minifierInstances[0]];
} else {
	assert.ok(minifierInstanceName, 'Minifier has multiple instances. Specify via --instance');
	minifierInstance = minifier.instances[minifierInstanceName];
}

if (!skipValidation) {
	try {
		await artifact.validate();
	} catch (error) {
		logError(error, 'pre-validation');
	}
}

const minified = await runMinifier(
	minifier,
	minifierInstance,
	artifact.code!,
	artifact.fullFilePath,
);

if (!skipValidation) {
	try {
		await artifact.validate(minified.code);
	} catch (error) {
		logError(error, 'post-validation');
	}
}

if (output !== undefined) {
	await fs.writeFile(output, minified.code);
}

logResult(minified);

if (save) {
	const saveToDirectory = path.join('results', artifact.name, minifier.name);
	const saveTo = path.join(saveToDirectory, `${Date.now()}.js`);

	await fs.mkdir(saveToDirectory, { recursive: true });
	await fs.writeFile(saveTo, minified.code);

	// console.log(`Saved to ${saveTo}`);
}

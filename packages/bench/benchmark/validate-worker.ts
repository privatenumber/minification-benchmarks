import fs from 'node:fs/promises';
import assert from 'node:assert';
import { cli } from 'cleye';
import { loadArtifact } from '@minification-benchmarks/artifacts';
import { logError } from './log.ts';

// In case 'node:assert' is used by the artifact tests
process.env.NO_COLOR = '1';

const argv = cli({
	name: 'validate-worker',
	flags: {
		artifact: {
			type: String,
			alias: 'a',
		},
		input: {
			type: String,
		},
	},
});

const {
	artifact: artifactName,
	input: inputPath,
} = argv.flags;

assert.ok(artifactName, 'Artifact must be passed in');

const stage = inputPath === undefined ? 'pre-validation' : 'post-validation';

try {
	const artifact = await loadArtifact(artifactName);
	const code = inputPath === undefined
		? undefined
		: await fs.readFile(inputPath, 'utf8');
	await artifact.validate(code);
} catch (error) {
	logError(error, stage);
}

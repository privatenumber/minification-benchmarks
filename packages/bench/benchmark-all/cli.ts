import assert from 'node:assert';
import { cli } from 'cleye';
import { getArtifacts, loadArtifact, type ArtifactLoaded } from '@minification-benchmarks/artifacts';
import { getMinifiers } from '@minification-benchmarks/minifiers';
import {
	getData,
	getRunnerMetadata,
	hasMatchingInputs,
	saveData,
	type CacheCheckOptions,
} from '@minification-benchmarks/data';
import { DEFAULT_MINIFIER_TIMEOUT } from '../benchmark/run-benchmark.ts';
import { benchmarkArtifacts } from './benchmark-artifacts.ts';
import type { MinifierInstance } from './types.ts';

const argv = cli({
	name: 'benchmark-all',
	flags: {
		artifact: {
			type: String,
			alias: 'a',
			description: 'Filter artifacts by name',
		},
		minifier: {
			type: String,
			alias: 'm',
			description: 'Filter minifiers by name',
		},
		runs: {
			type: Number,
			alias: 'r',
			default: 5,
			description: 'Number of measured runs per benchmark',
		},
		warmup: {
			type: Number,
			alias: 'w',
			default: 0,
			description: 'Number of unmeasured runs in separate workers before sampling',
		},
		timeout: {
			type: Number,
			alias: 't',
			default: DEFAULT_MINIFIER_TIMEOUT,
			description: 'Per-minification timeout in milliseconds',
		},
		force: {
			type: Boolean,
			alias: 'f',
			description: 'Re-run minifiers and overwrite existing results',
		},
		consistent: {
			type: Boolean,
			alias: 'c',
			default: false,
			description: 'Reuse all matching results, including errors, or rerun the entire selection on one runner. Use --force to retry cached errors.',
		},
		sort: {
			type: Boolean,
			alias: 's',
			description: 'Re-sort data',
		},
	},
});

const getMinifierKey = ({ minifier, instance }: MinifierInstance) => (
	minifier.name + (instance === 'default' ? '' : ` (${instance})`)
);

const loadArtifacts = async (
	filter?: string,
) => {
	let artifactNames = await getArtifacts();
	if (filter) {
		artifactNames = artifactNames.filter(artifact => artifact.match(filter));
	}
	assert.ok(artifactNames.length, 'No artifacts matched');

	const artifacts = await Promise.all(artifactNames.map(loadArtifact));

	return artifacts.toSorted((a, b) => a.size - b.size);
};

const loadMinifiers = async (
	filter?: string,
) => {
	const minifiers = await getMinifiers();

	let minifierInstances = minifiers.flatMap(
		minifier => (
			Object.keys(minifier.instances)
				.map((instance): MinifierInstance => ({
					minifier,
					instance,
				}))
		),
	);

	if (filter) {
		minifierInstances = minifierInstances.filter(({ minifier, instance }) => (
			minifier.name.match(filter)
			|| instance.match(filter)
		));
	}

	assert.ok(minifierInstances.length, 'No minifiers matched');

	return minifierInstances;
};

const allMatrixInputsMatch = (
	artifacts: ArtifactLoaded[],
	minifiers: MinifierInstance[],
	options: CacheCheckOptions,
	isFullMatrix: boolean,
) => {
	if (isFullMatrix) {
		const data = getData();
		const activeArtifacts = new Set(artifacts.map(artifact => artifact.name));
		const activeMinifiers = new Set(minifiers.map(getMinifierKey));
		const existingArtifacts = Object.keys(data);
		if (
			existingArtifacts.length !== activeArtifacts.size
			|| existingArtifacts.some(name => !activeArtifacts.has(name))
		) {
			return false;
		}
		for (const artifact of artifacts) {
			const existingMinifiers = Object.keys(data[artifact.name]?.minified ?? {});
			if (
				existingMinifiers.length !== activeMinifiers.size
				|| existingMinifiers.some(name => !activeMinifiers.has(name))
			) {
				return false;
			}
		}
	}

	return artifacts.every(artifact => minifiers.every(
		({ minifier, instance }) => hasMatchingInputs(artifact, minifier, instance, options),
	));
};

const pruneStaleEntries = (
	artifacts: ArtifactLoaded[],
	minifiers: MinifierInstance[],
) => {
	const data = getData();
	const artifactNames = new Set(artifacts.map(artifact => artifact.name));
	const minifierNames = new Set(minifiers.map(getMinifierKey));
	for (const [name, artifact] of Object.entries(data)) {
		if (!artifactNames.has(name)) {
			delete data[name];
			continue;
		}
		for (const minifierName of Object.keys(artifact.minified)) {
			if (!minifierNames.has(minifierName)) {
				delete artifact.minified[minifierName];
			}
		}
	}
};

const validateFlags = (
	runs: number,
	warmup: number,
	timeout: number,
) => {
	assert.ok(Number.isInteger(runs) && runs > 0, '--runs must be a positive integer');
	assert.ok(Number.isInteger(warmup) && warmup >= 0, '--warmup must be a non-negative integer');
	assert.ok(Number.isInteger(timeout) && timeout > 0, '--timeout must be a positive integer');
};

const main = async () => {
	const {
		artifact: filterArtifacts,
		minifier: filterMinifier,
		runs,
		warmup,
		timeout,
		force,
		consistent,
		sort,
	} = argv.flags;
	validateFlags(runs, warmup, timeout);

	const artifacts = await loadArtifacts(filterArtifacts);
	const minifiers = await loadMinifiers(filterMinifier);
	const isFullMatrix = filterArtifacts === undefined && filterMinifier === undefined;

	let effectiveForce = force;
	if (consistent && !force) {
		if (allMatrixInputsMatch(artifacts, minifiers, {
			runs,
			warmup,
		}, isFullMatrix)) {
			if (sort) {
				await saveData(true);
			}
			return;
		}
		effectiveForce = true;
	}

	await benchmarkArtifacts(
		artifacts,
		minifiers,
		runs,
		{
			force: effectiveForce,
			warmup,
			timeout,
			runner: getRunnerMetadata(),
		},
	);

	if (isFullMatrix) {
		pruneStaleEntries(artifacts, minifiers);
		await saveData(sort);
		return;
	}

	if (sort) {
		await saveData(true);
	}
};

await main();

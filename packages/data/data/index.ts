import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { readJsonFile } from '@minification-benchmarks/utils/read-json-file.ts';
import { sortObjectKeys } from '@minification-benchmarks/utils/sort-object-keys.ts';
import type { ArtifactLoaded } from '@minification-benchmarks/artifacts';
import type { MinifierLoaded } from '@minification-benchmarks/minifiers';
import type { BenchmarkResultWithRuns } from '@minification-benchmarks/bench/types.ts';
import type { Data, Artifact } from '../types.ts';
import { sortArtifacts, sortMinifiers } from './sort.ts';

const dataPath = path.join(import.meta.dirname, 'data.json');

export const data = await readJsonFile(dataPath).catch((error: NodeJS.ErrnoException) => {
	if (error.code === 'ENOENT') {
		return {};
	}
	throw error;
}) as Data;

export const saveData = async (
	minifiersSort = false,
) => {
	const sortedData = sortObjectKeys(data, sortArtifacts);

	if (minifiersSort) {
		for (const artifact of Object.values(sortedData)) {
			artifact.minified = sortObjectKeys(artifact.minified, sortMinifiers);
		}
	}

	const temporaryPath = `${dataPath}.${crypto.randomUUID()}.tmp`;
	await using cleanup = new AsyncDisposableStack();
	cleanup.defer(() => fs.rm(temporaryPath, { force: true }));
	await fs.writeFile(temporaryPath, `${JSON.stringify(sortedData, null, '\t')}\n`);
	await fs.rename(temporaryPath, dataPath);
};

const getArtifact = (
	artifact: ArtifactLoaded,
): Artifact | false => {
	const foundArtifact = data[artifact.name];
	const hasArtifact = (
		foundArtifact?.version === artifact.packageJson.version
		&& foundArtifact?.filePath === artifact.filePath
	);

	return hasArtifact && foundArtifact;
};

const getMinifierName = (
	minifier: MinifierLoaded,
	minifierInstance: string,
) => minifier.name + (minifierInstance === 'default' ? '' : ` (${minifierInstance})`);

export const saveResults = async (
	artifact: ArtifactLoaded,
	minifier: MinifierLoaded,
	minifierInstance: string,
	result: BenchmarkResultWithRuns,
) => {
	let foundArtifact = getArtifact(artifact);

	if (!foundArtifact) {
		foundArtifact = {
			version: artifact.packageJson.version,
			filePath: artifact.filePath,
			size: artifact.size,
			gzipSize: artifact.gzipSize,
			minified: {},
		};
		data[artifact.name] = foundArtifact;
	}

	const minifierName = getMinifierName(minifier, minifierInstance);
	foundArtifact.minified[minifierName] = {
		minifierPath: minifier.minifierPath!,
		version: minifier.meta.version,
		configHash: minifier.configHash!,
		node: process.version,
		result,
	};
	foundArtifact.minified = sortObjectKeys(foundArtifact.minified, sortMinifiers);

	await saveData();
};

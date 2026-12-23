import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { sortObjectKeys } from '@minification-benchmarks/utils/sort-object-keys.ts';
import type { ArtifactLoaded } from '@minification-benchmarks/artifacts';
import type { MinifierLoaded } from '@minification-benchmarks/minifiers';
import type { BenchmarkResultWithRuns } from '@minification-benchmarks/bench/types.ts';
import type { Data, Artifact, RunnerMetadata } from '../types.ts';
import { sortArtifacts, sortMinifiers } from './sort.ts';
import { getBenchHarnessHash } from './harness-hash.ts';

const dataPath = fileURLToPath(new URL('data.json', import.meta.url));

export const getRunnerMetadata = (): RunnerMetadata => {
	const cpus = os.cpus();
	return {
		cpuModel: cpus[0]?.model.trim() || 'unknown',
		cpuCores: cpus.length,
		platform: process.platform,
		arch: process.arch,
		node: process.version,
		timestamp: new Date().toISOString(),
	};
};

let cachedData: Data | undefined;

export const getData = (): Data => {
	if (!cachedData) {
		try {
			cachedData = JSON.parse(readFileSync(dataPath, 'utf8')) as Data;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				throw error;
			}
			cachedData = {};
		}
	}
	return cachedData;
};

export const saveData = async (
	minifiersSort = false,
) => {
	const sortedData = sortObjectKeys(getData(), sortArtifacts);

	if (minifiersSort) {
		for (const artifact of Object.values(sortedData)) {
			artifact.minified = sortObjectKeys(artifact.minified, sortMinifiers);
		}
	}

	const temporaryPath = `${dataPath}.${randomUUID()}.tmp`;
	try {
		await fs.writeFile(temporaryPath, `${JSON.stringify(sortedData, null, '\t')}\n`);
		await fs.rename(temporaryPath, dataPath);
	} finally {
		await fs.rm(temporaryPath, { force: true });
	}
};

export type CacheCheckOptions = {
	runs?: number;
	warmup?: number;
	benchHarnessHash?: string;
};

const getArtifact = (
	artifact: ArtifactLoaded,
): Artifact | false => {
	const foundArtifact = getData()[artifact.name];
	if (!foundArtifact) {
		return false;
	}
	const hasArtifact = (
		foundArtifact.version === artifact.packageJson.version
		&& (foundArtifact.package ?? artifact.name) === artifact.meta.package
		&& (foundArtifact.format ?? 'cjs') === artifact.format
		&& foundArtifact.filePath === artifact.filePath
		&& foundArtifact.artifactContentHash === artifact.contentHash
		&& foundArtifact.testFileHash === artifact.testFileHash
	);

	return hasArtifact && foundArtifact;
};

const getMinifierName = (
	minifier: MinifierLoaded,
	minifierInstance: string,
) => minifier.name + (minifierInstance === 'default' ? '' : ` (${minifierInstance})`);

const hasValidMinifierMetadata = (
	foundMinifier: Artifact['minified'][string] | undefined,
	minifier: MinifierLoaded,
	expectedHarnessHash: string,
): foundMinifier is Artifact['minified'][string] => Boolean(
	foundMinifier
	&& foundMinifier.version === minifier.meta.version
	&& foundMinifier.configHash === minifier.configHash
	&& foundMinifier.node === process.version
	&& foundMinifier.benchHarnessHash === expectedHarnessHash,
);

const getMatchingMinifier = (
	artifact: Artifact,
	minifier: MinifierLoaded,
	minifierInstance: string,
	options?: CacheCheckOptions,
) => {
	const minifierName = getMinifierName(minifier, minifierInstance);
	const foundMinifier = artifact.minified[minifierName];
	const expectedHarnessHash = options?.benchHarnessHash ?? getBenchHarnessHash();
	if (!hasValidMinifierMetadata(foundMinifier, minifier, expectedHarnessHash)) {
		return undefined;
	}

	if (options && 'data' in foundMinifier.result) {
		const { runs, warmupRuns } = foundMinifier.result.data;
		if (
			(options.runs !== undefined && runs !== options.runs)
			|| (options.warmup !== undefined && warmupRuns !== options.warmup)
		) {
			return undefined;
		}
	}

	return foundMinifier;
};

export const hasResults = (
	artifact: ArtifactLoaded,
	minifier: MinifierLoaded,
	minifierInstance: string,
	options?: CacheCheckOptions,
) => {
	const foundArtifact = getArtifact(artifact);
	if (!foundArtifact) {
		return false;
	}

	const foundMinifier = getMatchingMinifier(
		foundArtifact,
		minifier,
		minifierInstance,
		options,
	);
	return Boolean(foundMinifier && !('error' in foundMinifier.result));
};

export const hasMatchingInputs = (
	artifact: ArtifactLoaded,
	minifier: MinifierLoaded,
	minifierInstance: string,
	options?: CacheCheckOptions,
) => {
	const foundArtifact = getArtifact(artifact);
	if (!foundArtifact || !foundArtifact.runner) {
		return false;
	}

	return Boolean(
		getMatchingMinifier(
			foundArtifact,
			minifier,
			minifierInstance,
			options,
		),
	);
};

export type SaveResultsOptions = {
	runner?: RunnerMetadata;
	benchHarnessHash?: string;
};

export const saveResults = async (
	artifact: ArtifactLoaded,
	minifier: MinifierLoaded,
	minifierInstance: string,
	result: BenchmarkResultWithRuns,
	options?: SaveResultsOptions,
) => {
	let foundArtifact = getArtifact(artifact);
	const runner = options?.runner ?? getRunnerMetadata();

	if (foundArtifact) {
		foundArtifact.size = artifact.size;
		foundArtifact.gzipSize = artifact.gzipSize;
		foundArtifact.brotliSize = artifact.brotliSize;
		foundArtifact.zstdSize = artifact.zstdSize;
		foundArtifact.runner = runner;
	} else {
		foundArtifact = {
			...(artifact.meta.package === artifact.name ? {} : { package: artifact.meta.package }),
			version: artifact.packageJson.version,
			filePath: artifact.filePath,
			size: artifact.size,
			gzipSize: artifact.gzipSize,
			brotliSize: artifact.brotliSize,
			zstdSize: artifact.zstdSize,
			artifactContentHash: artifact.contentHash,
			testFileHash: artifact.testFileHash,
			runner,
			minified: {},
		};
		getData()[artifact.name] = foundArtifact;
	}

	foundArtifact.format = artifact.format;
	const minifierName = getMinifierName(minifier, minifierInstance);
	foundArtifact.minified[minifierName] = {
		minifierPath: minifier.minifierPath!,
		version: minifier.meta.version,
		configHash: minifier.configHash!,
		benchHarnessHash: options?.benchHarnessHash ?? getBenchHarnessHash(),
		node: process.version,
		result,
	};
	foundArtifact.minified = sortObjectKeys(foundArtifact.minified, sortMinifiers);

	await saveData();
};

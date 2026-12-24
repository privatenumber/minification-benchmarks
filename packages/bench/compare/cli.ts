import fs from 'node:fs/promises';
import assert from 'node:assert';
import path from 'node:path';
import { cli } from 'cleye';
import { getArtifacts, loadArtifact, type ArtifactLoaded } from '@minification-benchmarks/artifacts';
import { getMinifier, type MinifierLoaded } from '@minification-benchmarks/minifiers';
import { minifiersDirectory } from '@minification-benchmarks/minifiers/utils/minifiers-directory.ts';
import { getRunnerMetadata } from '@minification-benchmarks/data';
import {
	DEFAULT_MINIFIER_TIMEOUT,
	runValidationWorker,
} from '../benchmark/run-benchmark.ts';
import { benchmarkCompareEntry, type CompareEntryResult } from './run-compare.ts';
import { formatBytes, formatCompareTable } from './format-table.ts';

type ResolvedMinifier = {
	minifier: MinifierLoaded;
	instance: string;
	label: string;
	fileStem: string;
};

const parseList = (value?: string) => (
	value
		? value.split(',').map(item => item.trim()).filter(Boolean)
		: []
);

const getFileStem = (minifierPath: string) => {
	const normalized = minifierPath.replace(/\/index\.ts$/, '');
	return path.basename(normalized, '.ts');
};

const loadAvailableMinifiers = async (): Promise<ResolvedMinifier[]> => {
	const directoryEntries = await fs.readdir(minifiersDirectory);
	const files = directoryEntries.filter(filePath => !filePath.startsWith('_'));

	// Use allSettled so platform-specific or Composer-backed minifiers (e.g. jshrink
	// when Composer is not installed) do not block local comparisons of other minifiers.
	const settled = await Promise.allSettled(files.map(file => getMinifier(file)));
	const loaded = settled.flatMap(result => (
		result.status === 'fulfilled' ? [result.value] : []
	));

	return loaded.flatMap(minifier => (
		Object.keys(minifier.instances).map(instance => ({
			minifier,
			instance,
			label: minifier.name + (instance === 'default' ? '' : ` (${instance})`),
			fileStem: getFileStem(minifier.minifierPath!),
		}))
	));
};

const matchesSelector = (
	entry: ResolvedMinifier,
	selector: string,
	namePart: string,
	instancePart: string | undefined,
) => {
	if (instancePart !== undefined) {
		return (
			(entry.fileStem === namePart || entry.minifier.name === namePart)
			&& entry.instance === instancePart
		);
	}
	return (
		entry.label === selector
		|| entry.minifier.name === selector
		|| entry.fileStem === selector
	);
};

const resolveMinifiers = async (
	requested: string[],
): Promise<ResolvedMinifier[]> => {
	const allInstances = await loadAvailableMinifiers();

	if (requested.length === 0) {
		return allInstances;
	}

	const matched: ResolvedMinifier[] = [];
	const seen = new Set<string>();
	for (const selector of requested) {
		const [namePart, instancePart] = selector.includes(':')
			? selector.split(':', 2).map(part => part.trim())
			: [selector, undefined];

		const candidates = allInstances.filter(
			entry => matchesSelector(entry, selector, namePart, instancePart),
		);

		assert.ok(
			candidates.length > 0,
			`Unknown or unavailable minifier "${selector}". Available: ${allInstances.map(entry => `${entry.fileStem}${entry.instance === 'default' ? '' : `:${entry.instance}`}`).join(', ')}`,
		);

		for (const candidate of candidates) {
			if (!seen.has(candidate.label)) {
				seen.add(candidate.label);
				matched.push(candidate);
			}
		}
	}

	return matched;
};

const resolveArtifacts = async (
	requested: string[],
) => {
	const available = await getArtifacts();
	if (requested.length === 0) {
		const loaded = await Promise.all(available.map(loadArtifact));
		return loaded.toSorted((a, b) => a.size - b.size);
	}

	const availableSet = new Set(available);
	for (const name of requested) {
		assert.ok(
			availableSet.has(name),
			`Unknown artifact "${name}". Available: ${available.join(', ')}`,
		);
	}

	return await Promise.all(requested.map(loadArtifact));
};

const argv = cli({
	name: 'bench-compare',
	help: {
		description: 'Run local A/B minification comparisons with compression, stats, RSS, warm batch, and source map overhead',
		examples: [
			'pnpm bench-compare --minifiers esbuild,oxc-minify,swc --artifacts react,lodash --runs 5',
			'pnpm bench-compare -m esbuild,oxc-minify -a react --warm --sourcemap',
		],
	},
	flags: {
		minifiers: {
			type: String,
			alias: 'm',
			description: 'Comma-separated minifier names (e.g. esbuild,oxc-minify,swc,terser:no compress)',
		},
		artifacts: {
			type: String,
			alias: 'a',
			description: 'Comma-separated artifact names (e.g. react,lodash)',
		},
		runs: {
			type: Number,
			alias: 'r',
			default: 5,
			description: 'Number of measured runs',
		},
		warmup: {
			type: Number,
			alias: 'w',
			description: 'Number of unmeasured runs (default: 0 cold, 1 with --warm)',
		},
		timeout: {
			type: Number,
			alias: 't',
			default: DEFAULT_MINIFIER_TIMEOUT,
			description: 'Per-minification timeout in milliseconds',
		},
		warm: {
			type: Boolean,
			default: false,
			description: 'Measure in-process throughput after warmup without per-run Node spawn',
		},
		sourcemap: {
			type: Boolean,
			default: false,
			description: 'Measure source map size and speed overhead for supported minifiers',
		},
		baseline: {
			type: String,
			alias: 'b',
			description: 'Baseline minifier label for speedup ratio (defaults to first minifier)',
		},
		skipValidation: {
			type: Boolean,
			default: false,
			description: 'Skip pre/post validation for rapid local experimentation',
		},
		json: {
			type: Boolean,
			default: false,
			description: 'Output results as JSON',
		},
	},
});

const compareArtifact = async (
	artifact: ArtifactLoaded,
	minifiers: ResolvedMinifier[],
	options: {
		runs: number;
		warmup: number;
		timeout: number;
		warm: boolean;
		sourcemap: boolean;
		skipValidation: boolean;
	},
) => {
	if (!options.skipValidation) {
		const preValidationError = await runValidationWorker({
			artifact: artifact.name,
		});
		if (preValidationError) {
			throw new Error(
				`Pre-validation failed for artifact "${artifact.name}": ${preValidationError.error.message}`,
			);
		}
	}

	const entries: CompareEntryResult[] = [];
	for (const minifierEntry of minifiers) {
		const entryResult = await benchmarkCompareEntry({
			artifact: artifact.name,
			minifierName: minifierEntry.minifier.name,
			minifierLabel: minifierEntry.label,
			minifierPath: minifierEntry.minifier.minifierPath!,
			instance: minifierEntry.instance,
			runs: options.runs,
			warmup: options.warmup,
			timeout: options.timeout,
			warm: options.warm,
			sourcemap: options.sourcemap,
			skipValidation: options.skipValidation,
		});
		entries.push(entryResult);
	}

	return entries;
};

const main = async () => {
	const {
		minifiers: minifiersFlag,
		artifacts: artifactsFlag,
		runs,
		timeout,
		warm,
		warmup = Number(warm),
		sourcemap,
		baseline,
		skipValidation,
		json,
	} = argv.flags;

	assert.ok(Number.isInteger(runs) && runs > 0, '--runs must be a positive integer');
	assert.ok(Number.isInteger(warmup) && warmup >= 0, '--warmup must be a non-negative integer');
	assert.ok(Number.isInteger(timeout) && timeout > 0, '--timeout must be a positive integer');

	const [minifiers, artifacts] = await Promise.all([
		resolveMinifiers(parseList(minifiersFlag)),
		resolveArtifacts(parseList(artifactsFlag)),
	]);

	const runner = getRunnerMetadata();
	const modeLabel = warm ? 'warm' : 'cold';

	if (!json) {
		// eslint-disable-next-line no-console
		console.log(`Runner: ${runner.cpuModel} (${runner.cpuCores} cores) | ${runner.platform} ${runner.arch} | Node ${runner.node}`);
	}

	const artifactOutputs: Record<string, {
		version: string;
		size: number;
		gzipSize: number;
		brotliSize: number;
		zstdSize: number;
		results: CompareEntryResult[];
	}> = {};

	for (const artifact of artifacts) {
		const entries = await compareArtifact(artifact, minifiers, {
			runs,
			warmup,
			timeout,
			warm,
			sourcemap,
			skipValidation,
		});

		artifactOutputs[artifact.name] = {
			version: artifact.packageJson.version,
			size: artifact.size,
			gzipSize: artifact.gzipSize,
			brotliSize: artifact.brotliSize,
			zstdSize: artifact.zstdSize,
			results: entries,
		};

		if (!json) {
			// eslint-disable-next-line no-console
			console.log(
				`\nArtifact: ${artifact.name} v${artifact.packageJson.version} `
				+ `(Raw: ${formatBytes(artifact.size)} | Gzip: ${formatBytes(artifact.gzipSize)} | `
				+ `Brotli: ${formatBytes(artifact.brotliSize)} | Zstd: ${formatBytes(artifact.zstdSize)}) `
				+ `[${modeLabel} | ${runs} runs, ${warmup} warmup]`,
			);
			// eslint-disable-next-line no-console
			console.log(formatCompareTable(entries, {
				includeSourcemap: sourcemap,
				baseline,
			}));
		}
	}

	if (json) {
		// eslint-disable-next-line no-console
		console.log(JSON.stringify({
			runner,
			mode: modeLabel,
			runs,
			warmup,
			sourcemap,
			artifacts: artifactOutputs,
		}, null, '\t'));
	}
};

await main();

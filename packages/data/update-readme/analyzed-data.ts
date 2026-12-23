import type {
	BenchmarkError,
	BenchmarkResultSuccessWithRuns,
	BenchmarkResultWithRuns,
} from '@minification-benchmarks/bench/types.ts';
import { getData } from '../data/index.ts';
import type { Artifact, Data, Minifier } from '../types.ts';
import {
	computeCorpusTotals,
	computeStandings,
	rankArtifactMinifiers,
	type RankedMinifier,
	type RankedSuccess,
	type RoundResult,
} from './scoring.ts';

export type BestMinifier = [name: string, Minifier<BenchmarkResultSuccessWithRuns>];
export type MinifierWithScore = RankedMinifier & { minifier: Minifier };

export const isSuccessful = (
	entry: MinifierWithScore,
): entry is RankedSuccess & { minifier: Minifier<BenchmarkResultSuccessWithRuns> } => 'data' in entry.minifier.result;

export const isTimeout = (
	result: BenchmarkResultWithRuns,
) => 'error' in result && result.error.message === 'timeout';

export const isHardError = (
	result: BenchmarkResultWithRuns,
) => 'error' in result && result.error.message !== 'timeout';

export const isEliminated = (
	result: BenchmarkResultWithRuns,
): result is BenchmarkError => 'error' in result;

export type AnalyzedArtifact = Artifact & {
	minifiedWithScores: MinifierWithScore[];
	bestMinified: BestMinifier[];
	bestMinzipped: BestMinifier[];
	bestSpeed: BestMinifier[];
	paretoMinifiers: string[];
};

export type AnalyzedData = [name: string, artifact: AnalyzedArtifact][];

const getWinners = (
	minifiers: BestMinifier[],
	metric: 'minifiedBytes' | 'minzippedBytes' | 'time',
) => {
	const best = Math.min(...minifiers.map(([, minifier]) => minifier.result.data[metric]));
	return minifiers.filter(([, minifier]) => minifier.result.data[metric] === best);
};

const analyzeArtifact = (artifact: Artifact): AnalyzedArtifact => {
	const entries = Object.entries(artifact.minified);
	const successful = entries.filter((entry): entry is BestMinifier => 'data' in entry[1].result);
	const results = entries.map(([minifierName, { result }]): RoundResult => (
		'data' in result
			? {
				minifierName,
				bytes: result.data.minzippedBytes,
				time: result.data.time,
			}
			: {
				minifierName,
				failure: isTimeout(result) ? 'timeout' : 'error',
			}
	));
	const minifiedWithScores = rankArtifactMinifiers(results).map(entry => ({
		...entry,
		minifier: artifact.minified[entry.minifierName],
	}));

	return {
		...artifact,
		minifiedWithScores,
		bestMinified: getWinners(successful, 'minifiedBytes'),
		bestMinzipped: getWinners(successful, 'minzippedBytes'),
		bestSpeed: getWinners(successful, 'time'),
		paretoMinifiers: minifiedWithScores
			.filter(entry => entry.pareto)
			.map(entry => entry.minifierName),
	};
};

export const getAnalyzedData = (data: Data = getData()): AnalyzedData => Object.entries(data)
	.sort(([, a], [, b]) => a.size - b.size)
	.map(([name, artifact]) => [name, analyzeArtifact(artifact)]);

export const getChampion = (data: AnalyzedData) => computeStandings(
	data.map(([, artifact]) => artifact.minifiedWithScores),
);

const getFormatStandings = (data: AnalyzedData) => {
	const { cjs, esm } = Object.groupBy(data, ([, artifact]) => artifact.format ?? 'cjs');
	if (!cjs || !esm) {
		return [];
	}

	return ([['CJS', cjs], ['ESM', esm]] as const).map(([format, subset]) => {
		const { allStandings } = getChampion(subset);
		return {
			format,
			artifactCount: subset.length,
			byName: new Map(allStandings.map((standing, index) => [standing.name, {
				rank: standing.eligible ? index + 1 : undefined,
				wins: standing.wins,
				completedRounds: standing.completedRounds,
			}])),
		};
	});
};

/** Sorted by roundWins descending, averageRank ascending, then name. Not by corpus score. */
export const getCorpusTotals = (data: AnalyzedData) => {
	const summary = computeCorpusTotals(data.map(([, artifact]) => artifact.minifiedWithScores));
	let totalOriginalBytes = 0;
	let totalOriginalGzipBytes = 0;
	for (const [, artifact] of data) {
		totalOriginalBytes += artifact.size;
		totalOriginalGzipBytes += artifact.gzipSize;
	}

	const totals = summary.totals.map(({
		bytes, time, pctAboveSmallest, ...item
	}) => {
		let totalMinifiedBytes = 0;
		for (const [, artifact] of data) {
			const { result } = artifact.minified[item.minifierName];
			if ('data' in result) {
				totalMinifiedBytes += result.data.minifiedBytes;
			}
		}
		return {
			...item,
			minifierPath: data[0][1].minified[item.minifierName].minifierPath,
			totalMinifiedBytes,
			totalMinzippedBytes: bytes,
			totalTime: time,
			pctSizeOverhead: pctAboveSmallest,
		};
	});

	return {
		...summary,
		formats: getFormatStandings(data),
		totalOriginalBytes,
		totalOriginalGzipBytes,
		totals,
	};
};

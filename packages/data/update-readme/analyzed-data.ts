import type { BenchmarkError, BenchmarkResultSuccessWithRuns, BenchmarkResultWithRuns } from '@minification-benchmarks/bench/types.ts';
import { data } from '../data/index.ts';
import type { Artifact, Data, Minifier } from '../types.ts';

export const SPEED_WEIGHT = 0.3;
export const SCORE_EPSILON = 1e-9;

export type BestMinifier = [name: string, Minifier<BenchmarkResultSuccessWithRuns>];

export type MinifierWithScore<T = BenchmarkResultWithRuns> = {
	minifierName: string;
	minifier: Minifier<T>;
	score: number;
	rank: number;
	pctSizeOverhead: number;
	speedRatio: number;
	speedPenalty: number;
};

export const isSuccessful = (entry: MinifierWithScore): entry is MinifierWithScore<BenchmarkResultSuccessWithRuns> => 'data' in entry.minifier.result;
export const isTimeout = (result: BenchmarkResultWithRuns) => 'error' in result && result.error.message === 'timeout';
export const isEliminated = (result: BenchmarkResultWithRuns): result is BenchmarkError => 'error' in result && result.error.message !== 'timeout';

export type ScoredMinifiers = {
	minifiedWithScores: MinifierWithScore[];
	bestMinified: BestMinifier[];
	bestMinzipped: BestMinifier[];
	bestSpeed: BestMinifier[];
};

export type AnalyzedArtifact = Artifact & ScoredMinifiers;
export type AnalyzedDataEntry = [artifactName: string, AnalyzedArtifact];
export type AnalyzedData = AnalyzedDataEntry[];

const compareNames = (a: string, b: string) => (a < b ? -1 : (a > b ? 1 : 0));

export const getChampion = (analyzedData: AnalyzedData) => {
	const totals = new Map<string, { name: string;
		wins: number;
		rankSum: number;
		rounds: number; }>();
	for (const [, artifact] of analyzedData) {
		for (const entry of artifact.minifiedWithScores) {
			if (!isSuccessful(entry)) {
				continue;
			}
			const name = entry.minifierName;
			const total = totals.get(name) ?? {
				name,
				wins: 0,
				rankSum: 0,
				rounds: 0,
			};
			total.wins += Number(entry.rank === 1);
			total.rankSum += entry.rank;
			total.rounds += 1;
			totals.set(name, total);
		}
	}
	const standings = [...totals.values()]
		.filter(total => total.rounds === analyzedData.length)
		.toSorted((a, b) => (
			b.wins - a.wins || a.rankSum / a.rounds - b.rankSum / b.rounds || compareNames(a.name, b.name)
		));
	return {
		champion: standings[0],
		standings,
	};
};

const getWinners = (minifiers: BestMinifier[], metric: 'minifiedBytes' | 'minzippedBytes' | 'time') => {
	const best = Math.min(...minifiers.map(([, minifier]) => minifier.result.data[metric]));
	return minifiers.filter(([, minifier]) => minifier.result.data[metric] === best);
};

const getScoredMinifiers = (minified: [string, Minifier][]): ScoredMinifiers => {
	const successful = minified.filter((entry): entry is BestMinifier => 'data' in entry[1].result);
	const bestMinified = getWinners(successful, 'minifiedBytes');
	const bestMinzipped = getWinners(successful, 'minzippedBytes');
	const bestSpeed = getWinners(successful, 'time');
	const minSize = bestMinzipped[0]?.[1].result.data.minzippedBytes ?? 0;
	const minTime = bestSpeed[0]?.[1].result.data.time ?? 0;
	const entries = minified.map(([minifierName, minifier]): MinifierWithScore => {
		const { result } = minifier;
		if ('error' in result) {
			return {
				minifierName,
				minifier,
				score: Number.POSITIVE_INFINITY,
				rank: minified.length,
				pctSizeOverhead: 0,
				speedRatio: 0,
				speedPenalty: 0,
			};
		}
		const { minzippedBytes, time } = result.data;
		const pctSizeOverhead = minSize > 0 ? ((minzippedBytes - minSize) / minSize) * 100 : 0;
		const speedRatio = minTime > 0 && time > 0 ? time / minTime : 1;
		const speedPenalty = SPEED_WEIGHT * Math.log2(Math.max(1, speedRatio));
		return {
			minifierName,
			minifier,
			score: pctSizeOverhead + speedPenalty,
			rank: 0,
			pctSizeOverhead,
			speedRatio,
			speedPenalty,
		};
	}).toSorted((a, b) => a.score - b.score || compareNames(a.minifierName, b.minifierName));

	let rank = 1;
	for (let index = 0; index < successful.length; index += 1) {
		if (entries[index].score - entries[rank - 1].score > SCORE_EPSILON) {
			rank = index + 1;
		}
		entries[index].rank = rank;
	}
	return {
		minifiedWithScores: entries,
		bestMinified,
		bestMinzipped,
		bestSpeed,
	};
};

export const getAnalyzedData = (sourceData: Data = data): AnalyzedData => Object.entries(sourceData)
	.toSorted(([, a], [, b]) => a.size - b.size)
	.map(([name, artifact]) => [name, {
		...artifact,
		...getScoredMinifiers(Object.entries(artifact.minified)),
	}]);

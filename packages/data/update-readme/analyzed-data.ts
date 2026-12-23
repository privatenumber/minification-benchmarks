import { minBy } from 'lodash-es';
import type {
	BenchmarkError,
	BenchmarkResultSuccessWithRuns,
	BenchmarkResultWithRuns,
} from '@minification-benchmarks/bench/types.ts';
import { getData } from '../data/index.ts';
import type { Artifact, Data, Minifier } from '../types.ts';

/**
 * Exchange rate between speed and minzipped size overhead:
 * 0.3 * log2(10) ≈ 0.997%, so 10x faster trades for ~1% minzipped size.
 */
export const SPEED_WEIGHT = 0.3;

export type BestMinifier = [
	name: string,
	Minifier<BenchmarkResultSuccessWithRuns>,
];

export type MinifierWithScore<T = BenchmarkResultWithRuns> = {
	minifierName: string;
	minifier: Minifier<T>;
	score: number;
	rank: number;
	pctAboveSmallest: T extends BenchmarkResultSuccessWithRuns ? number : number | undefined;
	speedRatio: T extends BenchmarkResultSuccessWithRuns ? number : number | undefined;
	speedPenalty: T extends BenchmarkResultSuccessWithRuns ? number : number | undefined;
	pareto: boolean;
};

export const isSuccessful = (
	entry: MinifierWithScore,
): entry is MinifierWithScore<BenchmarkResultSuccessWithRuns> => 'data' in entry.minifier.result;

export const isTimeout = (
	result: BenchmarkResultWithRuns,
) => 'error' in result && result.error.message === 'timeout';

export const isHardError = (
	result: BenchmarkResultWithRuns,
) => 'error' in result && result.error.message !== 'timeout';

export const isEliminated = (
	result: BenchmarkResultWithRuns,
): result is BenchmarkError => 'error' in result;

export type ScoredMinifiers = {
	minifiedWithScores: MinifierWithScore[];
	bestMinified: BestMinifier[];
	bestMinzipped: BestMinifier[];
	bestSpeed: BestMinifier[];
	paretoMinifiers: string[];
};

export type AnalyzedArtifact = Artifact & ScoredMinifiers;
export type AnalyzedDataEntry = [ArtifactName: string, AnalyzedArtifact];
export type AnalyzedData = AnalyzedDataEntry[];

export type MinifierStanding = {
	name: string;
	wins: number;
	rankSum: number;
	rounds: number;
	completedRounds: number;
	timeouts: number;
	errors: number;
	averageRank: number;
	eligible: boolean;
};

export type CorpusTotal = {
	minifierName: string;
	minifierPath: string;
	totalMinifiedBytes: number;
	totalMinzippedBytes: number;
	totalTime: number;
	pctSizeOverhead: number;
	speedRatio: number;
	score: number;
	pareto: boolean;
	roundWins: number;
	averageRank: number;
};

export type CorpusSummary = {
	artifactCount: number;
	totalOriginalBytes: number;
	totalOriginalGzipBytes: number;
	totals: CorpusTotal[];
	incomplete: MinifierStanding[];
};

const compareNames = (a: string, b: string) => (a < b ? -1 : (a > b ? 1 : 0));

const computeScore = (
	minzippedBytes: number,
	time: number,
	bestMinzippedBytes: number,
	fastestTime: number,
) => {
	const pctAboveSmallest = bestMinzippedBytes > 0
		? ((minzippedBytes - bestMinzippedBytes) / bestMinzippedBytes) * 100
		: 0;
	const speedRatio = fastestTime > 0 ? time / fastestTime : 1;
	const log2TimeRatio = fastestTime > 0 && time > 0
		? Math.max(0, Math.log2(time / fastestTime))
		: 0;
	const speedPenalty = SPEED_WEIGHT * log2TimeRatio;

	return {
		pctAboveSmallest,
		speedRatio,
		speedPenalty,
		score: pctAboveSmallest + speedPenalty,
	};
};

/**
 * Computes the 2D Pareto frontier (non-dominated in minzippedBytes and time) in O(n log n).
 * An entry is non-dominated if no other entry has both <= minzippedBytes and <= time
 * with at least one strict inequality. Exact ties in both dimensions remain non-dominated.
 */
const getParetoSet = (
	entries: {
		name: string;
		minzippedBytes: number;
		time: number;
	}[],
) => {
	const sorted = entries.toSorted((a, b) => (
		a.minzippedBytes - b.minzippedBytes
		|| a.time - b.time
	));
	const pareto = new Set<string>();
	let bestTimeFromSmallerSize = Number.POSITIVE_INFINITY;
	let index = 0;

	while (index < sorted.length) {
		const currentSize = sorted[index].minzippedBytes;
		const groupMinTime = sorted[index].time;

		if (groupMinTime < bestTimeFromSmallerSize) {
			while (
				index < sorted.length
				&& sorted[index].minzippedBytes === currentSize
				&& sorted[index].time === groupMinTime
			) {
				pareto.add(sorted[index].name);
				index += 1;
			}
			bestTimeFromSmallerSize = groupMinTime;
		}

		while (index < sorted.length && sorted[index].minzippedBytes === currentSize) {
			index += 1;
		}
	}

	return pareto;
};

const getWinners = (
	minifiers: BestMinifier[],
	metric: 'minifiedBytes' | 'minzippedBytes' | 'time',
) => {
	const best = minBy(minifiers, ([, minifier]) => minifier.result.data[metric]);
	return best
		? minifiers.filter(
			([, minifier]) => minifier.result.data[metric] === best[1].result.data[metric],
		)
		: [];
};

const assignRanks = (
	sorted: Omit<MinifierWithScore, 'rank'>[],
): MinifierWithScore[] => {
	const totalMinifiers = sorted.length;
	let currentRank = 0;

	return sorted.map((entry, index) => {
		if (!('data' in entry.minifier.result)) {
			// Failed and timed-out runs take the last-place rank penalty rather than tying at nOk + 1
			return {
				...entry,
				rank: totalMinifiers,
			};
		}

		if (index === 0 || entry.score !== sorted[index - 1].score) {
			currentRank = index + 1;
		}

		return {
			...entry,
			rank: currentRank,
		};
	});
};

const getScoredMinifiers = (
	minified: [string, Minifier][],
): ScoredMinifiers => {
	const successfulMinifiers = minified.flatMap(([name, minifier]): BestMinifier[] => {
		if ('error' in minifier.result) {
			return [];
		}
		return [[name, minifier] as BestMinifier];
	});

	const bestMinified = getWinners(successfulMinifiers, 'minifiedBytes');
	const bestMinzipped = getWinners(successfulMinifiers, 'minzippedBytes');
	const bestSpeed = getWinners(successfulMinifiers, 'time');

	const bestMinzippedBytes = bestMinzipped[0]?.[1].result.data.minzippedBytes ?? 0;
	const fastestTime = bestSpeed[0]?.[1].result.data.time ?? 0;

	const paretoSet = getParetoSet(
		successfulMinifiers.map(([name, minifier]) => ({
			name,
			minzippedBytes: minifier.result.data.minzippedBytes,
			time: minifier.result.data.time,
		})),
	);

	const unscoredSorted = minified
		.map(([minifierName, minifier]): Omit<MinifierWithScore, 'rank'> => {
			const { result } = minifier;
			if ('error' in result) {
				return {
					minifierName,
					minifier,
					score: Number.POSITIVE_INFINITY,
					pctAboveSmallest: undefined,
					speedRatio: undefined,
					speedPenalty: undefined,
					pareto: false,
				};
			}

			const {
				pctAboveSmallest,
				speedRatio,
				speedPenalty,
				score,
			} = computeScore(
				result.data.minzippedBytes,
				result.data.time,
				bestMinzippedBytes,
				fastestTime,
			);

			return {
				minifierName,
				minifier,
				score,
				pctAboveSmallest,
				speedRatio,
				speedPenalty,
				pareto: paretoSet.has(minifierName),
			};
		})
		.toSorted((a, b) => (
			a.score === b.score
				? compareNames(a.minifierName, b.minifierName)
				: a.score - b.score
		));

	const minifiedWithScores = assignRanks(unscoredSorted);
	const paretoMinifiers = minifiedWithScores
		.filter(entry => entry.pareto)
		.map(entry => entry.minifierName);

	return {
		minifiedWithScores,
		bestMinified,
		bestMinzipped,
		bestSpeed,
		paretoMinifiers,
	};
};

const getOrCreateStanding = (
	totals: Map<string, Omit<MinifierStanding, 'averageRank' | 'eligible'>>,
	name: string,
) => {
	let standing = totals.get(name);
	if (!standing) {
		standing = {
			name,
			wins: 0,
			rankSum: 0,
			rounds: 0,
			completedRounds: 0,
			timeouts: 0,
			errors: 0,
		};
		totals.set(name, standing);
	}
	return standing;
};

const recordRoundEntry = (
	standing: Omit<MinifierStanding, 'averageRank' | 'eligible'>,
	entry: MinifierWithScore,
	best: MinifierWithScore | undefined,
) => {
	standing.rankSum += entry.rank;
	standing.rounds += 1;

	if (isSuccessful(entry)) {
		standing.completedRounds += 1;
		if (best && isSuccessful(best) && entry.score === best.score) {
			standing.wins += 1;
		}
		return;
	}

	if (isTimeout(entry.minifier.result)) {
		standing.timeouts += 1;
		return;
	}

	standing.errors += 1;
};

export const getChampion = (analyzedData: AnalyzedData) => {
	const totalRounds = analyzedData.length;
	const totals = new Map<string, Omit<MinifierStanding, 'averageRank' | 'eligible'>>();

	for (const [, artifact] of analyzedData) {
		const entries = artifact.minifiedWithScores;
		const best = entries[0];
		for (const entry of entries) {
			const standing = getOrCreateStanding(totals, entry.minifierName);
			recordRoundEntry(standing, entry, best);
		}
	}

	const allRecords: MinifierStanding[] = [...totals.values()].map(record => ({
		...record,
		averageRank: record.rounds > 0 ? record.rankSum / record.rounds : 0,
		eligible: totalRounds > 0 && record.completedRounds === totalRounds,
	}));

	const standings = allRecords
		.filter(record => record.eligible)
		.toSorted((a, b) => (
			b.wins - a.wins
			|| a.averageRank - b.averageRank
			|| compareNames(a.name, b.name)
		));

	const incomplete = allRecords
		.filter(record => !record.eligible)
		.toSorted((a, b) => (
			b.completedRounds - a.completedRounds
			|| a.errors - b.errors
			|| a.averageRank - b.averageRank
			|| compareNames(a.name, b.name)
		));

	return {
		champion: standings[0],
		standings,
		incomplete,
		allStandings: [...standings, ...incomplete],
	};
};

export const getCorpusTotals = (analyzedData: AnalyzedData): CorpusSummary => {
	const { standings, incomplete } = getChampion(analyzedData);
	let totalOriginalBytes = 0;
	let totalOriginalGzipBytes = 0;

	for (const [, artifact] of analyzedData) {
		totalOriginalBytes += artifact.size;
		totalOriginalGzipBytes += artifact.gzipSize;
	}

	const rawTotals = standings.map((standing) => {
		let totalMinifiedBytes = 0;
		let totalMinzippedBytes = 0;
		let totalTime = 0;
		let minifierPath = '';

		for (const [, artifact] of analyzedData) {
			const minifier = artifact.minified[standing.name];
			if (!minifier || !('data' in minifier.result)) {
				continue;
			}
			minifierPath ||= minifier.minifierPath;
			totalMinifiedBytes += minifier.result.data.minifiedBytes;
			totalMinzippedBytes += minifier.result.data.minzippedBytes;
			totalTime += minifier.result.data.time;
		}

		return {
			minifierName: standing.name,
			minifierPath,
			totalMinifiedBytes,
			totalMinzippedBytes,
			totalTime,
			roundWins: standing.wins,
			averageRank: standing.averageRank,
		};
	});

	const bestTotalMinzipped = rawTotals.length > 0
		? Math.min(...rawTotals.map(item => item.totalMinzippedBytes))
		: 0;
	const fastestTotalTime = rawTotals.length > 0
		? Math.min(...rawTotals.map(item => item.totalTime))
		: 0;
	const paretoSet = getParetoSet(
		rawTotals.map(item => ({
			name: item.minifierName,
			minzippedBytes: item.totalMinzippedBytes,
			time: item.totalTime,
		})),
	);

	const totals: CorpusTotal[] = rawTotals.map((item) => {
		const { pctAboveSmallest, speedRatio, score } = computeScore(
			item.totalMinzippedBytes,
			item.totalTime,
			bestTotalMinzipped,
			fastestTotalTime,
		);
		return {
			...item,
			pctSizeOverhead: pctAboveSmallest,
			speedRatio,
			score,
			pareto: paretoSet.has(item.minifierName),
		};
	});

	return {
		artifactCount: analyzedData.length,
		totalOriginalBytes,
		totalOriginalGzipBytes,
		totals,
		incomplete,
	};
};

export const getAnalyzedData = (sourceData: Data = getData()): AnalyzedData => {
	const artifacts = Object.entries(sourceData).toSorted((
		[, { size: sizeA }],
		[, { size: sizeB }],
	) => sizeA - sizeB);

	return artifacts.map(([name, artifact]) => [
		name,
		{
			...artifact,
			...getScoredMinifiers(Object.entries(artifact.minified)),
		},
	]);
};

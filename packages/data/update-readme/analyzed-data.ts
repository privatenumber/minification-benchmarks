import { minBy } from 'lodash-es';
import type { BenchmarkResultSuccessWithRuns, BenchmarkResultWithRuns } from '@minification-benchmarks/bench/types.ts';
import { data } from '../data/index.ts';
import type { Artifact, Minifier } from '../types.ts';

export type BestMinifier = [
	name: string,
	Minifier<BenchmarkResultSuccessWithRuns>,
];

export type MinifierWithScore<T = BenchmarkResultWithRuns> = {
	minifierName: string;
	minifier: Minifier<T>;
	score: number;
};

export const isSuccessful = (m: MinifierWithScore): m is MinifierWithScore<BenchmarkResultSuccessWithRuns> => 'data' in m.minifier.result;

export type ScoredMinifiers = {
	minifiedWithScores: MinifierWithScore[];
	bestMinified: BestMinifier[];
	bestMinzipped: BestMinifier[];
	bestSpeed: BestMinifier[];
};

export type AnalyzedArtifact = Artifact & ScoredMinifiers;
export type AnalyzedDataEntry = [ArtifactName: string, AnalyzedArtifact];
export type AnalyzedData = AnalyzedDataEntry[];

export const isEliminated = (result: BenchmarkResultWithRuns) => (
	'error' in result && result.error.message !== 'timeout'
);

export const getChampion = (analyzedData: AnalyzedData) => {
	const eliminated = new Set(analyzedData.flatMap(([, artifact]) => (
		Object.entries(artifact.minified).filter(([, minifier]) => isEliminated(minifier.result))
			.map(([name]) => name)
	)));
	// A minifier that never completed a round (e.g. timed out everywhere) can't be champion
	const completed = new Set(analyzedData.flatMap(([, artifact]) => (
		Object.entries(artifact.minified).filter(([, minifier]) => 'data' in minifier.result)
			.map(([name]) => name)
	)));
	const totals = new Map<string, {
		name: string;
		wins: number;
		rankSum: number;
		rounds: number;
	}>();
	for (const [, artifact] of analyzedData) {
		const entries = artifact.minifiedWithScores;
		const best = entries[0];
		let rank = 0;
		for (const [index, entry] of entries.entries()) {
			if (index === 0 || entry.score !== entries[index - 1].score) {
				rank = index + 1;
			}
			if (eliminated.has(entry.minifierName) || !completed.has(entry.minifierName)) {
				continue;
			}
			let total = totals.get(entry.minifierName);
			if (!total) {
				total = {
					name: entry.minifierName,
					wins: 0,
					rankSum: 0,
					rounds: 0,
				};
				totals.set(entry.minifierName, total);
			}
			total.rankSum += rank;
			total.rounds += 1;
			if (best && isSuccessful(best) && isSuccessful(entry) && entry.score === best.score) {
				total.wins += 1;
			}
		}
	}
	const standings = [...totals.values()].sort((a, b) => (
		b.wins - a.wins
		|| a.rankSum / a.rounds - b.rankSum / b.rounds
		|| (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0))
	));
	return {
		champion: standings[0],
		standings,
	};
};

// Dynamically adjust the time weight based on the time penalty
const sizeWeight = 0.85;
const baseTimeWeight = 0.15;
const weightSwing = 0.35;

const getRange = (numbers: number[]) => {
	const min = Math.min(...numbers);
	const max = Math.max(...numbers);
	const range = max - min;
	return {
		min,
		max,
		range,
	};
};

const getWinners = (minifiers: BestMinifier[], metric: 'minifiedBytes' | 'minzippedBytes' | 'time') => {
	const best = minBy(minifiers, ([, minifier]) => minifier.result.data[metric]);
	return best
		? minifiers.filter(
			([, minifier]) => minifier.result.data[metric] === best[1].result.data[metric],
		)
		: [];
};

const getScoredMinifiers = (
	minified: [string, Minifier][],
): ScoredMinifiers => {
	// Filter out unsuccessful minifiers
	const successfulMinifiers = minified.flatMap(([name, minifier]): BestMinifier[] => {
		if ('error' in minifier.result) {
			return [];
		}
		return [[name, minifier] as BestMinifier];
	});

	// Find the best performers for each metric
	const bestMinified = getWinners(successfulMinifiers, 'minifiedBytes');
	const bestMinzipped = getWinners(successfulMinifiers, 'minzippedBytes');
	const bestSpeed = getWinners(successfulMinifiers, 'time');

	// Calculate the range of sizes and times for normalization
	const { min: minSize, range: sizeRange } = getRange(
		successfulMinifiers.map(([, m]) => m.result.data.minzippedBytes),
	);

	const { min: minTime, range: timeRange } = getRange(
		successfulMinifiers.map(([, m]) => m.result.data.time),
	);

	const times = successfulMinifiers.map(([, m]) => m.result.data.time).sort((a, b) => a - b);
	const medianTime = times.length % 2 === 0
		? (times[times.length / 2 - 1] + times[times.length / 2]) / 2
		: times[Math.floor(times.length / 2)];

	// Calculate the score for each minifier
	const minifiedWithScores = minified
		.map(([minifierName, minifier]) => {
			const { result } = minifier;
			let score;

			if ('error' in result) {
				score = Number.POSITIVE_INFINITY;
			} else {
				// Min-max normalization
				const normalizedSize = sizeRange ? (result.data.minzippedBytes - minSize) / sizeRange : 0;
				const normalizedTime = timeRange ? (result.data.time - minTime) / timeRange : 0;

				/**
				 * Calculates a time penalty factor using the logistic sigmoid function.
				 *
				 * The logarithmic ratio makes the penalty depend on relative speed, not milliseconds.
				 */
				const timeRatio = medianTime === 0 && result.data.time === 0
					? 1
					: result.data.time / medianTime;
				const timePenaltyFactor = 1 / (1 + Math.exp(-2 * Math.log2(timeRatio)));

				/**
				 * Dynamically increases the time weight based on how slow the minifier is,
				 * effectively adding a penalty for slowness. The size weight remains fixed.
				 *
				 * If a minifier is fast (timePenaltyFactor ≈ 0):
				 * - Time is weighted lightly at its base value (0.15).
				 * - The final score is dominated by the normalized size.
				 *
				 * If a minifier is slow (timePenaltyFactor ≈ 1):
				 * - Time is weighted more heavily (up to 0.50).
				 * - The final score is significantly impacted by both size and time.
				 */
				const dynamicTimeWeight = baseTimeWeight + (weightSwing * timePenaltyFactor);

				score = (sizeWeight * normalizedSize) + (dynamicTimeWeight * normalizedTime);
			}

			return {
				minifierName,
				minifier,
				score,
			};
		});

	minifiedWithScores.sort((a, b) => a.score - b.score);

	return {
		minifiedWithScores,
		bestMinified,
		bestMinzipped,
		bestSpeed,
	};
};

export const getAnalyzedData = (results = data): AnalyzedData => {
	const artifacts = Object.entries(results);
	artifacts.sort((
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

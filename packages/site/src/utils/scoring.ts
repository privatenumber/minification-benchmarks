import {
	SPEED_WEIGHT,
	computeCorpusTotals,
	rankArtifactMinifiers,
	type MinifierStanding,
	type RankedMinifier,
	type RankedSuccess,
	type RoundResult,
} from '@minification-benchmarks/data/scoring';
import type {
	BenchmarkErrorSummary,
	BenchmarkSuccessSummary,
	MinifierArtifactResult,
	SiteArtifact,
	SizeMetric,
} from '../types.ts';

export const metricLabels: Record<SizeMetric, string> = {
	minzipped: 'Minzipped (Gzip)',
	minified: 'Minified (Raw)',
	brotli: 'Brotli',
	zstd: 'Zstd',
};

export const metricShortLabels: Record<SizeMetric, string> = {
	minzipped: 'Gzip',
	minified: 'Raw',
	brotli: 'Brotli',
	zstd: 'Zstd',
};

export const speedWeightPresets = [
	{
		label: 'Size only',
		value: 0,
		description: 'Rank strictly by output size',
	},
	{
		label: 'Balanced',
		value: SPEED_WEIGHT,
		description: '10x speed ≈ 1% size',
	},
	{
		label: 'Speed-leaning',
		value: 1,
		description: '2x speed ≈ 1% size',
	},
	{
		label: 'Speed-first',
		value: 2,
		description: '2x speed ≈ 2% size',
	},
] as const;

export const getMetricBytes = (summary: BenchmarkSuccessSummary, metric: SizeMetric) => (
	summary[`${metric}Bytes`]
);

const originalSizes = {
	minzipped: 'gzipSize',
	minified: 'size',
	brotli: 'brotliSize',
	zstd: 'zstdSize',
} as const;

export const getOriginalMetricBytes = (artifact: SiteArtifact, metric: SizeMetric) => (
	artifact[originalSizes[metric]]
);

const toRoundResult = (
	minifierName: string,
	result: MinifierArtifactResult,
	metric: SizeMetric,
): RoundResult => {
	const bytes = result.data && getMetricBytes(result.data, metric);
	if (!result.data || bytes === undefined) {
		return {
			minifierName,
			failure: result.error?.isTimeout ? 'timeout' : 'error',
		};
	}
	return {
		minifierName,
		bytes,
		time: result.data.medianTime ?? result.data.time,
	};
};

export type ScatterPoint = RankedSuccess & {
	name: string;
	version: string;
	iqrTime?: number;
	percentVsOriginal?: number;
	isSmallest: boolean;
	isFastest: boolean;
	isWinner: boolean;
	error?: never;
};

export type ArtifactScoredEntry = ScatterPoint | (Extract<RankedMinifier, { failure: string }> & {
	version: string;
	error: BenchmarkErrorSummary;
});

type ExcludedItem = {
	name: string;
	reason: string;
	isError: boolean;
	passed?: number;
	total?: number;
};

const buildScatter = (
	ranked: RankedMinifier[],
	getDetails: (name: string) => Pick<ScatterPoint, 'version' | 'iqrTime'>,
	originalBytes: number | undefined,
	excluded: ExcludedItem[],
) => {
	const successes = ranked.filter((entry): entry is RankedSuccess => !('failure' in entry));
	const minimumBytes = successes.length > 0 ? Math.min(...successes.map(({ bytes }) => bytes)) : 0;
	const minimumTime = successes.length > 0 ? Math.min(...successes.map(({ time }) => time)) : 0;
	const points: ScatterPoint[] = successes.map(entry => ({
		...entry,
		name: entry.minifierName,
		...getDetails(entry.minifierName),
		percentVsOriginal: originalBytes
			? ((entry.bytes - originalBytes) / originalBytes) * 100
			: undefined,
		isSmallest: entry.bytes === minimumBytes,
		isFastest: entry.time === minimumTime,
		isWinner: entry.rank === 1,
	}));
	return {
		points,
		frontier: points.filter(point => point.pareto)
			.toSorted((a, b) => a.time - b.time || a.bytes - b.bytes),
		excluded,
		minimumBytes,
		minimumTime,
	};
};

const evaluateArtifact = (
	artifact: SiteArtifact,
	names: string[],
	metric: SizeMetric,
	speedWeight: number,
) => {
	const results = names.filter(name => artifact.results[name])
		.map(name => toRoundResult(name, artifact.results[name], metric));
	const ranked = rankArtifactMinifiers(results, speedWeight);
	const failures = ranked.filter(entry => 'failure' in entry).map((entry) => {
		const { version, error } = artifact.results[entry.minifierName];
		return {
			...entry,
			version,
			error: error ?? {
				message: `No ${metricShortLabels[metric]} measurement`,
				isTimeout: false,
			},
		};
	});
	const scatter = buildScatter(
		ranked,
		name => ({
			version: artifact.results[name].version,
			iqrTime: artifact.results[name].data?.iqrTime,
		}),
		getOriginalMetricBytes(artifact, metric),
		failures.map(({ minifierName, error }) => ({
			name: minifierName,
			reason: error.message,
			isError: !error.isTimeout,
		})),
	);
	const entries: ArtifactScoredEntry[] = [...scatter.points, ...failures];
	return {
		artifact,
		entries,
		entriesByMinifier: Object.fromEntries(entries.map(entry => [entry.minifierName, entry])),
		scatter,
	};
};

const describeIncomplete = (standing: MinifierStanding, total: number): ExcludedItem => {
	const reasons = [];
	if (standing.timeouts) {
		reasons.push(`${standing.timeouts} timeout${standing.timeouts === 1 ? '' : 's'}`);
	}
	if (standing.errors) {
		reasons.push(`${standing.errors} error${standing.errors === 1 ? '' : 's'}`);
	}
	return {
		name: standing.name,
		passed: standing.completedRounds,
		total,
		reason: reasons.join(', ') || 'Missing results',
		isError: standing.errors > 0,
	};
};

export const evaluateBenchmarks = (
	artifacts: SiteArtifact[],
	activeMinifierNames: string[],
	metric: SizeMetric,
	speedWeight = SPEED_WEIGHT,
) => {
	const evaluated = artifacts.map(artifact => (
		evaluateArtifact(artifact, activeMinifierNames, metric, speedWeight)
	));
	const summary = computeCorpusTotals(evaluated.map(artifact => artifact.entries), speedWeight);
	const sizes = artifacts.map(artifact => getOriginalMetricBytes(artifact, metric));
	const originalBytes = sizes.every(size => size !== undefined)
		? sizes.reduce((sum, size) => sum + size, 0)
		: undefined;

	// The scatter plot ranks summed measurements as one round. Standings count individual round wins.
	const corpus = buildScatter(
		rankArtifactMinifiers(summary.totals, speedWeight),
		name => ({ version: artifacts[0].results[name].version }),
		originalBytes,
		summary.incomplete.map(standing => describeIncomplete(standing, summary.artifactCount)),
	);
	const allStandings = summary.allStandings.map((standing, index) => {
		let paretoCount = 0;
		let scoreSum = 0;
		for (const { entriesByMinifier } of evaluated) {
			const entry = entriesByMinifier[standing.name];
			if (entry && !entry.error) {
				paretoCount += Number(entry.pareto);
				scoreSum += entry.score;
			}
		}
		return {
			...standing,
			rank: index + 1,
			paretoCount,
			averageScore: standing.completedRounds ? scoreSum / standing.completedRounds : null,
		};
	});
	const standings = allStandings.slice(0, summary.standings.length).map((standing, index) => ({
		...standing,
		corpus: summary.totals[index],
	}));
	return {
		artifacts: evaluated,
		artifactsByName: Object.fromEntries(evaluated.map(result => [result.artifact.name, result])),
		standings,
		incomplete: summary.incomplete,
		allStandings,
		champion: standings.at(0) ?? null,
		corpus,
	};
};

export type EvaluationResult = ReturnType<typeof evaluateBenchmarks>;
export type StandingRow = EvaluationResult['allStandings'][number];
export type RankedStanding = EvaluationResult['standings'][number];

import { describe, expect, test } from 'manten';
import { getData } from '../../data/index.ts';
import type { Artifact } from '../../types.ts';
import {
	getAnalyzedData,
	getChampion,
	getCorpusTotals,
	isEliminated,
	isHardError,
	isSuccessful,
	isTimeout,
} from '../../update-readme/analyzed-data.ts';
import { allFailed, benchmarkData, success } from '../fixtures/benchmark-data.ts';
import {
	SCORE_EPSILON,
	SPEED_WEIGHT,
	computeCorpusTotals,
	computeStandings,
	type Measurement,
	rankArtifactMinifiers,
	scoreRound,
} from '@minification-benchmarks/data/scoring';

describe('scoring', () => {
	test('balances 10x speed against about 1% size and supports a custom speed weight', () => {
		const fast = scoreRound(10_100, 10, 10_000, 10);
		expect(fast).toStrictEqual({
			pctAboveSmallest: 1,
			speedRatio: 1,
			speedPenalty: 0,
			score: 1,
		});
		const small = scoreRound(10_000, 100, 10_000, 10);
		expect(small.speedRatio).toBe(10);
		expect(small.speedPenalty).toBeCloseTo(SPEED_WEIGHT * Math.log2(10), 6);
		expect(small.score).toBeCloseTo(0.996_578, 5);

		const results = [
			{
				minifierName: 'fast',
				bytes: 10_100,
				time: 10,
			},
			{
				minifierName: 'small',
				bytes: 10_000,
				time: 100,
			},
		];
		expect(rankArtifactMinifiers(results)[0].minifierName).toBe('small');
		const weighted = computeCorpusTotals([rankArtifactMinifiers(results, 1)], 1);
		expect(weighted.champion?.name).toBe('fast');
		expect(weighted.totals[1].speedPenalty).toBeCloseTo(Math.log2(10), 6);
	});

	test('shares ranks and wins within the score tolerance without chaining near-ties', () => {
		expect(SCORE_EPSILON).toBe(1e-9);
		const round = rankArtifactMinifiers([
			{
				minifierName: 'first',
				bytes: 100,
				time: 1,
			},
			{
				minifierName: 'near',
				bytes: 100,
				time: 1 + 2e-9,
			},
			{
				minifierName: 'outside',
				bytes: 100,
				time: 1 + 3e-9,
			},
		]);
		expect(round.map(entry => entry.rank)).toStrictEqual([1, 1, 3]);
		const { standings } = computeStandings([round]);
		expect(standings.map(({ name, wins }) => [name, wins])).toStrictEqual([
			['first', 1], ['near', 1], ['outside', 0],
		]);
	});

	test('keeps exact Pareto ties and excludes same-size, same-time and strictly dominated losers', () => {
		const round = rankArtifactMinifiers([
			{
				minifierName: 'exact-tie-b',
				bytes: 100,
				time: 50,
			},
			{
				minifierName: 'exact-tie-a',
				bytes: 100,
				time: 50,
			},
			{
				minifierName: 'same-size-slower',
				bytes: 100,
				time: 60,
			},
			{
				minifierName: 'bigger-same-time',
				bytes: 110,
				time: 50,
			},
			{
				minifierName: 'bigger-faster',
				bytes: 110,
				time: 20,
			},
			{
				minifierName: 'dominated-both',
				bytes: 120,
				time: 30,
			},
			{
				minifierName: 'failed-tool',
				failure: 'timeout',
			},
		]);
		expect(round.filter(entry => entry.pareto).map(entry => entry.minifierName)).toStrictEqual([
			'exact-tie-a', 'exact-tie-b', 'bigger-faster',
		]);
		expect(round.map(entry => entry.rank)).toStrictEqual([1, 1, 3, 4, 5, 6, 7]);
	});

	test('crossing the timeout limit does not change scores of the other finishers', () => {
		const { echarts } = benchmarkData;
		const minified = Object.fromEntries(Object.entries(echarts.minified).map(([name, minifier]) => [
			name,
			isTimeout(minifier.result) ? success(150_000, 35_000, 9900) : minifier,
		]));
		const [[, timedOut]] = getAnalyzedData({ echarts });
		const [[, slow]] = getAnalyzedData({
			echarts: {
				...echarts,
				minified,
			},
		});
		const finishers = timedOut.minifiedWithScores.filter(isSuccessful);
		const names = new Set(finishers.map(entry => entry.minifierName));
		const remaining = slow.minifiedWithScores.filter(entry => names.has(entry.minifierName));
		expect(remaining).toStrictEqual(finishers);
	});

	test('sums only complete tools and computes the corpus Pareto frontier', () => {
		const summary = getCorpusTotals(getAnalyzedData(benchmarkData));
		expect(summary.artifactCount).toBe(12);
		expect(summary.totals.length).toBe(8);
		expect(summary.totalOriginalBytes).toBe(7_800_000);
		expect(summary.totalOriginalGzipBytes).toBe(1_950_000);
		const [oxc, swc] = summary.totals;
		expect(oxc.minifierName).toBe('oxc-minify');
		expect(oxc.roundWins).toBe(8);
		expect(oxc.totalMinifiedBytes).toBe(480_000);
		expect(oxc.totalMinzippedBytes).toBe(120_000);
		expect(oxc.totalTime).toBe(120);
		expect(oxc.pctSizeOverhead).toBe(0);
		expect(swc.minifierName).toBe('@swc/core');
		expect(swc.roundWins).toBe(4);
		expect(swc.totalMinzippedBytes).toBeGreaterThan(oxc.totalMinzippedBytes);
		expect(swc.totalTime).toBeGreaterThan(oxc.totalTime);
		const frontier = summary.totals.filter(item => item.pareto);
		expect(frontier.map(item => item.minifierName)).toStrictEqual([
			'oxc-minify', '@tdewolff/minify', 'bun', '@cminify/cminify-linux-x64',
		]);
	});

	test('sorts the table by round wins then average rank, not the score of the totals', () => {
		const small = {
			...benchmarkData.react,
			minified: {
				winner: success(400, 100, 1),
				runnerUp: success(440, 110, 1),
				third: success(480, 120, 1),
			},
		};
		const large = {
			...benchmarkData.typescript,
			minified: {
				winner: success(6000, 1500, 1),
				runnerUp: success(4000, 1000, 1),
				third: success(4000, 1000, 1),
			},
		};
		const { totals } = getCorpusTotals(getAnalyzedData({
			a: small,
			b: small,
			c: large,
		}));
		expect(totals.map(item => item.minifierName)).toStrictEqual(['winner', 'runnerUp', 'third']);
		expect(totals[0].score).toBeGreaterThan(totals[1].score);
		expect(totals[1].averageRank).toBeLessThan(totals[2].averageRank);
	});

	test('gives every failed round last-place rank and excludes timeouts and errors', () => {
		const analyzed = getAnalyzedData(benchmarkData);
		const { champion, incomplete } = getChampion(analyzed);
		expect(champion?.name).toBe('oxc-minify');
		expect(new Set(incomplete.map(item => item.name))).toStrictEqual(new Set([
			'terser', 'uglify-js', 'google-closure-compiler', 'tedivm/jshrink', 'babel-minify',
		]));
		const typescript = analyzed.find(([name]) => name === 'typescript')![1];
		const failed = typescript.minifiedWithScores.filter(entry => !isSuccessful(entry));
		expect(failed.length).toBe(5);
		for (const entry of failed) {
			expect(entry.rank).toBe(13);
			expect(isEliminated(entry.minifier.result)).toBe(true);
			expect(isTimeout(entry.minifier.result)).toBe(true);
			expect(isHardError(entry.minifier.result)).toBe(false);
		}
	});

	test('one timeout or missing round disqualifies even the most frequent winner', () => {
		const round = rankArtifactMinifiers([
			{
				minifierName: 'fast',
				bytes: 100,
				time: 1,
			},
			{
				minifierName: 'missing',
				bytes: 100,
				time: 1,
			},
			{
				minifierName: 'steady',
				bytes: 200,
				time: 2,
			},
		]);
		const last = rankArtifactMinifiers([
			{
				minifierName: 'fast',
				failure: 'timeout',
			},
			{
				minifierName: 'steady',
				bytes: 200,
				time: 2,
			},
		]);
		const summary = computeCorpusTotals([round, round, last]);
		expect(summary.champion?.name).toBe('steady');
		expect(summary.totals.map(item => item.minifierName)).toStrictEqual(['steady']);
		expect(summary.incomplete.map(item => item.wins)).toStrictEqual([2, 2]);
		const empty = getCorpusTotals(getAnalyzedData(allFailed));
		expect(empty.champion).toBeUndefined();
		expect(empty.standings).toStrictEqual([]);
		expect(empty.totals).toStrictEqual([]);
	});
});

const assertFrontier = (points: (Measurement & { pareto: boolean })[]) => {
	for (const point of points) {
		const dominated = points.some(other => (
			other.bytes <= point.bytes && other.time <= point.time
			&& (other.bytes < point.bytes || other.time < point.time)
		));
		expect(point.pareto).toBe(!dominated);
	}
};

describe('live scoring invariants', () => {
	test('successful scores are finite and monotonic, and only non-dominated tools are on the frontier', () => {
		const data = getAnalyzedData();
		for (const [, artifact] of data) {
			const finishers = artifact.minifiedWithScores.filter(isSuccessful);
			assertFrontier(finishers);
			let previous = 0;
			for (const entry of finishers) {
				expect(Number.isFinite(entry.score)).toBe(true);
				expect(entry.score).toBeGreaterThanOrEqual(previous);
				previous = entry.score;
			}
		}
		const summary = computeCorpusTotals(data.map(([, artifact]) => artifact.minifiedWithScores));
		assertFrontier(summary.totals);
	});

	test('adding or removing non-frontier tools preserves the other scores and their order', () => {
		for (const artifact of Object.values(getData())) {
			const rank = (minified: Artifact['minified']) => {
				const [[, analyzed]] = getAnalyzedData({
					sample: {
						...artifact,
						minified,
					},
				});
				return analyzed.minifiedWithScores.filter(isSuccessful);
			};
			const baseline = rank(artifact.minified);
			const distractor = success(
				artifact.size * 2,
				Math.max(artifact.gzipSize, ...baseline.map(entry => entry.bytes)) * 2,
				Math.max(1, ...baseline.map(entry => entry.time)) * 2,
			);
			const added = rank({
				...artifact.minified,
				distractor,
			});
			expect(added.filter(entry => entry.minifierName !== 'distractor')).toStrictEqual(baseline);
			for (const { minifierName, pareto } of baseline) {
				if (pareto) {
					continue;
				}
				const subset = Object.fromEntries(
					Object.entries(artifact.minified).filter(([name]) => name !== minifierName),
				);
				const expected = baseline.filter(entry => entry.minifierName !== minifierName);
				expect(rank(subset).map(entry => [entry.minifierName, entry.score])).toStrictEqual(
					expected.map(entry => [entry.minifierName, entry.score]),
				);
			}
		}
	});

	test('every complete minifier outranks every incomplete one', () => {
		const artifacts = Object.values(getData());
		const names = new Set(artifacts.flatMap(artifact => Object.keys(artifact.minified)));
		const complete = new Set([...names].filter(name => artifacts.every(({ minified }) => (
			minified[name] && 'data' in minified[name].result
		))));
		const { allStandings, standings } = getChampion(getAnalyzedData());
		expect(new Set(allStandings.map(item => item.name))).toStrictEqual(names);
		expect(new Set(standings.map(item => item.name))).toStrictEqual(complete);
		expect(allStandings.slice(0, complete.size)).toStrictEqual(standings);
	});
});

import { expect, test } from 'manten';
import {
	SCORE_EPSILON,
	SPEED_WEIGHT,
	computePareto,
	computeStandings,
	rankArtifactMinifiers,
	scoreRound,
	type Measurement,
} from '@minification-benchmarks/data/scoring';
import { evaluateBenchmarks } from '../../src/utils/scoring.ts';
import type { MinifierArtifactResult, SiteArtifact } from '../../src/types.ts';

const sample = (name: string, results: SiteArtifact['results']): SiteArtifact => ({
	name,
	format: 'cjs',
	version: '1.0.0',
	filePath: '/index.js',
	size: 10_000,
	gzipSize: 4000,
	brotliSize: 3500,
	zstdSize: 3600,
	npmUrl: `https://www.npmjs.com/package/${name}/v/1.0.0`,
	sourceUrl: `https://unpkg.com/${name}@1.0.0/index.js`,
	results,
});

const success = (bytes: number, time: number): MinifierArtifactResult => ({
	version: '1.0.0',
	data: {
		minifiedBytes: bytes * 2,
		minzippedBytes: bytes,
		time,
	},
});

const failure = (isTimeout: boolean): MinifierArtifactResult => ({
	version: '1.0.0',
	error: {
		message: isTimeout ? 'Timed out' : 'Invalid output',
		isTimeout,
	},
});

test('uses the same size and speed trade-off as the README, including size-only mode', () => {
	const artifact = sample('sample', {
		fast: success(1050, 10),
		small: success(1000, 100),
	});
	const balanced = evaluateBenchmarks([artifact], ['fast', 'small'], 'minzipped');
	const { points } = balanced.artifacts[0].scatter;
	expect(points[0].score).toBe(scoreRound(1000, 100, 1000, 10, SPEED_WEIGHT).score);
	expect(points[1].score).toBe(5);
	const sizeOnly = evaluateBenchmarks([artifact], ['fast', 'small'], 'minzipped', 0);
	expect(sizeOnly.corpus.points[0].score).toBe(0);
});

test('pairwise speed penalties stay the same when the fastest tool is omitted', () => {
	const artifact = sample('sample', {
		a: success(1020, 40),
		b: success(1010, 160),
		c: success(1040, 10),
	});
	const difference = (names: string[]) => {
		const { points } = evaluateBenchmarks([artifact], names, 'minzipped').corpus;
		const penalties = new Map(points.map(point => [point.name, point.speedPenalty]));
		return penalties.get('b')! - penalties.get('a')!;
	};
	expect(Math.abs(difference(['a', 'b', 'c']) - difference(['a', 'b']))).toBeLessThan(1e-12);
});

test('preserves Pareto ties and the shared non-chaining score tolerance', () => {
	const results = {
		fast: success(1500, 10),
		balanced: success(1100, 25),
		tied: success(1100, 25),
		dominated: success(1200, 30),
		small: success(1000, 100),
	};
	const { corpus } = evaluateBenchmarks([sample('sample', results)], Object.keys(results), 'minzipped');
	expect(corpus.frontier.map(point => point.time)).toStrictEqual([10, 25, 25, 100]);
	const frontier = new Set(corpus.frontier.map(point => point.name));
	expect(frontier).toStrictEqual(computePareto(corpus.points));

	const almostTied = sample('sample', {
		a: success(1000, 1),
		b: success(1000, 2 ** (SCORE_EPSILON * 0.75)),
		c: success(1000, 2 ** (SCORE_EPSILON * 1.5)),
	});
	const evaluation = evaluateBenchmarks([almostTied], ['c', 'b', 'a'], 'minzipped', 1);
	expect(evaluation.artifacts[0].entries.map(entry => entry.rank)).toStrictEqual([1, 1, 3]);
	expect(evaluation.corpus.points.map(point => point.rank)).toStrictEqual([1, 1, 3]);
	expect(evaluation.champion?.name).toBe('a');
});

test('uses the selected compression metric and unrounded median, not the mean', () => {
	const artifact = sample('sample', {
		modern: {
			version: '1.0.0',
			data: {
				minifiedBytes: 5200,
				minzippedBytes: 2100,
				brotliBytes: 1850,
				zstdBytes: 1900,
				time: 200,
				medianTime: 18.012,
				iqrTime: 2,
			},
		},
		legacy: success(2000, 100),
	});
	const evaluate = (metric: 'brotli' | 'zstd') => evaluateBenchmarks([artifact], ['legacy', 'modern'], metric);
	const { standings, incomplete, artifacts } = evaluate('brotli');
	expect(standings.map(row => [row.name, row.totalBytes, row.totalTime])).toStrictEqual([['modern', 1850, 18.012]]);
	expect(incomplete.map(row => row.name)).toStrictEqual(['legacy']);
	expect(artifacts[0].scatter.points[0].iqrTime).toBe(2);
	expect(evaluate('zstd').champion?.totalBytes).toBe(1900);
});

test('a tool with two wins and one timeout cannot beat a 3/3 completer or enter the standings', () => {
	const artifacts = ['a', 'b', 'c'].map(name => sample(name, {
		sprinter: name === 'c' ? failure(true) : success(900, 10),
		steady: success(1000, 10),
		other: success(1100, 10),
	}));
	const evaluation = evaluateBenchmarks(artifacts, ['sprinter', 'other', 'steady'], 'minzipped');
	expect(evaluation.champion?.name).toBe('steady');
	expect(evaluation.standings.map(row => row.name)).toStrictEqual(['steady', 'other']);
	expect(evaluation.allStandings.map(row => [row.name, row.completedRounds])).toStrictEqual([
		['steady', 3], ['other', 3], ['sprinter', 2],
	]);
	const unranked = evaluation.incomplete.map(row => (
		[row.name, row.wins, row.timeouts, row.eligible]
	));
	expect(unranked).toStrictEqual([['sprinter', 2, 1, false]]);
	expect(evaluation.corpus.points.map(point => point.name)).toStrictEqual(['steady', 'other']);
	expect(evaluateBenchmarks(artifacts, ['sprinter'], 'minzipped').champion).toBeNull();
});

test('multiple failures sort deterministically after successes and never win an all-failed round', () => {
	const artifact = sample('sample', {
		broken: failure(false),
		timeout: failure(true),
		working: success(1000, 20),
	});
	const evaluation = evaluateBenchmarks([artifact], ['timeout', 'working', 'broken'], 'minzipped');
	const measurement: Measurement = {
		minifierName: 'working',
		time: 20,
		bytes: 1000,
	};
	const expected = rankArtifactMinifiers([
		{
			minifierName: 'broken',
			failure: 'error',
		},
		{
			minifierName: 'timeout',
			failure: 'timeout',
		},
		measurement,
	]);
	const actual = evaluation.artifacts[0].entries.map(entry => [entry.minifierName, entry.rank]);
	expect(actual).toStrictEqual(expected.map(entry => [entry.minifierName, entry.rank]));
	expect(evaluation.incomplete).toStrictEqual(computeStandings([expected]).incomplete);
	const allFailed = evaluateBenchmarks([artifact], ['timeout', 'broken'], 'minzipped');
	expect(allFailed.standings).toStrictEqual([]);
	expect(allFailed.corpus.points).toStrictEqual([]);
	expect(allFailed.champion).toBeNull();
});

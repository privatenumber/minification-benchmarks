import { describe, expect, test } from 'manten';
import type { Data, Minifier } from '../types.ts';
import { getAnalyzedData, getChampion, SCORE_EPSILON } from '../update-readme/analyzed-data.ts';
import { getBarChartConfig } from '../update-readme/bar-chart.ts';
import { getMessage } from '../update-readme/ai-analysis/get-message.ts';

const minifier = (result: Minifier['result']): Minifier => Object.freeze({
	minifierPath: 'fixture.ts',
	version: '1.0.0',
	configHash: 'fixture',
	node: process.version,
	result: Object.freeze(result),
});
const run = (minzippedBytes: number, time = 1) => minifier({
	data: {
		minifiedBytes: minzippedBytes * 2,
		minzippedBytes,
		time,
		runs: 5,
	},
});
const failure = (message: string, stage: string) => minifier({
	error: {
		message,
		stage,
	},
});
const round = (minified: Data[string]['minified']): Data[string] => Object.freeze({
	version: '1.0.0',
	filePath: '/fixture.js',
	size: 1000,
	gzipSize: 500,
	minified: Object.freeze(minified),
});
const analyze = (data: Data) => getAnalyzedData(Object.freeze(data));

const finishers = {
	b: run(101, 2),
	a: run(101, 2),
	c: run(100),
	d: run(103),
};
const race = analyze({
	first: round({
		b: run(100),
		a: run(100),
		d: run(100, 2 ** (SCORE_EPSILON / 0.4)),
		partial: run(100, 2 ** (SCORE_EPSILON / 0.2)),
		c: run(103),
		stalled: run(104),
		broken: run(105),
	}),
	second: round({
		...finishers,
		stalled: run(104),
		broken: failure('parse error', 'minify'),
	}),
	third: round({
		...finishers,
		stalled: failure('timeout', 'minify'),
		broken: failure('invalid output', 'validate'),
	}),
});

describe('benchmark data', () => {
	test('adding a slower, larger non-winner leaves existing scores and order unchanged', () => {
		const tools = {
			fast: run(101),
			small: run(100, 2),
		};
		const scores = (data: Data) => analyze(data)[0][1].minifiedWithScores
			.map(({ minifierName, score }) => [minifierName, score]);
		const base = scores({ first: round(tools) });
		expect(base).toStrictEqual([['small', 0.3], ['fast', 1]]);
		expect(scores({
			first: round({
				...tools,
				outlier: run(200, 5000),
			}),
		}).slice(0, -1)).toStrictEqual(base);
	});

	test('ranks near ties without chaining and chooses a champion only from finishers', () => {
		const ranks = race[0][1].minifiedWithScores
			.map(({ minifierName, rank }) => [minifierName, rank]);
		expect(ranks).toStrictEqual([
			['a', 1], ['b', 1], ['d', 1], ['partial', 4], ['c', 5], ['stalled', 6], ['broken', 7],
		]);
		const { champion, standings } = getChampion(race);
		expect(champion?.name).toBe('c');
		expect(standings.map(({ name, wins, rankSum }) => [name, wins, rankSum])).toStrictEqual([
			['c', 2, 7], ['a', 1, 5], ['b', 1, 5], ['d', 1, 9],
		]);
	});

	test('charts stack score components in rank order and label errors in red', () => {
		const { data, options } = getBarChartConfig(...race[2]);
		expect(options.indexAxis).toBe('y');
		expect([options.scales.x.stacked, options.scales.y.stacked]).toStrictEqual([true, true]);
		expect(data.labels).toStrictEqual(['c', 'a', 'b', 'd', 'broken', 'stalled']);
		const [size, speed] = data.datasets;
		expect(size.data).toStrictEqual([0, 1, 1, 3, 0, 0]);
		expect(speed.data).toStrictEqual([0, 0.3, 0.3, 0, 0, 0]);
		expect(speed.isError).toStrictEqual([false, false, false, false, true, true]);
		expect(options.plugins.datalabels.color({
			dataset: speed,
			dataIndex: 4,
		})).toBe('#b91c1c');
		expect(options.plugins.datalabels.formatter(0, {
			dataset: speed,
			dataIndex: 5,
		})).toBe('Timed out (>10s)');
	});

	test('prompts include every round result, hard failure and timeout', () => {
		const prompt = getMessage([], new Map(), race);
		const rounds = prompt.split('# Eliminated')[0].split('## Round ').slice(1);
		expect(rounds).toHaveLength(3);
		for (const result of rounds) {
			for (const name of Object.keys(race[0][1].minified)) {
				expect(result).toContain(`| ${name} |`);
			}
		}
		expect(rounds[2]).toContain('| stalled | - | - | - | - | - | Timed out (>10s) |');
		expect(rounds[1]).toContain('| partial | - | - | - | - | - | No result |');
		expect(prompt).toContain('Ineligible due to at least one timeout: stalled.');
		expect(prompt.split('# Eliminated')[1].trim()).toBe('## broken\n\n- "second" (minify): "parse error"\n- "third" (validate): "invalid output"');
	});
});

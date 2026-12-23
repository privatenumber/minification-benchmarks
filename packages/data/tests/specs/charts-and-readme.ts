import { describe, expect, test } from 'manten';
import { allFailed, benchmarkData } from '../fixtures/benchmark-data.ts';
import { getAnalyzedData, isSuccessful } from '../../update-readme/analyzed-data.ts';
import { getBarChartConfig, getBarChartUrl } from '../../update-readme/bar-chart.ts';
import { getMessage } from '../../update-readme/ai-analysis/get-message.ts';
import {
	generateBenchmarkTable,
	generateBenchmarks,
	generateOverallTable,
} from '../../update-readme/benchmarks.ts';

const assertMonotonicStackedBars = (
	artifact: ReturnType<typeof getAnalyzedData>[number][1],
	sizeValues: number[],
	speedValues: number[],
	rowLabels: string[],
) => {
	// Stacked totals stay monotonically non-decreasing across successful rows (no inversions)
	const okCount = artifact.minifiedWithScores.filter(isSuccessful).length;
	let previousTotal = -1;
	for (let index = 0; index < okCount; index += 1) {
		const total = sizeValues[index] + speedValues[index];
		expect(total).toBeGreaterThanOrEqual(previousTotal - 0.015);
		previousTotal = total;
	}

	// Failed and timed-out minifiers stay visible with explicit status labels
	for (let index = okCount; index < artifact.minifiedWithScores.length; index += 1) {
		expect(sizeValues[index]).toBe(0);
		expect(speedValues[index]).toBe(0);
		expect(rowLabels[index]).toMatch(/^(?:Timed out \(>10s\)|Failed \(.+\))$/);
	}
};

const assertChartUrls = (
	name: string,
	artifact: ReturnType<typeof getAnalyzedData>[number][1],
) => {
	const lightUrl = getBarChartUrl(name, artifact, artifact.minifiedWithScores, false);
	const darkUrl = getBarChartUrl(name, artifact, artifact.minifiedWithScores, true);

	expect(lightUrl.startsWith('https://quickchart.io/chart?')).toBe(true);
	expect(darkUrl.startsWith('https://quickchart.io/chart?')).toBe(true);
	expect(lightUrl).not.toBe(darkUrl);
	expect(lightUrl.length).toBeLessThan(4000);
	expect(darkUrl.length).toBeLessThan(4000);
};

const assertArtifactChart = (
	name: string,
	artifact: ReturnType<typeof getAnalyzedData>[number][1],
) => {
	const lightConfig = getBarChartConfig(name, artifact, artifact.minifiedWithScores, false);
	const darkConfig = getBarChartConfig(name, artifact, artifact.minifiedWithScores, true);
	const lightPlugins = lightConfig.options!.plugins!;
	const darkPlugins = darkConfig.options!.plugins!;

	expect(lightConfig.type).toBe('bar');
	expect(lightConfig.options!.indexAxis).toBe('y');
	expect(lightConfig.data.labels).not.toContain('Original');
	expect(lightConfig.data.labels!.length).toBe(artifact.minifiedWithScores.length);

	const subtitle = lightPlugins.subtitle!.text;
	expect(String(subtitle)).toContain('Original:');

	const [sizeDataset, speedDataset] = lightConfig.data.datasets;
	assertMonotonicStackedBars(
		artifact,
		sizeDataset.data as number[],
		speedDataset.data as number[],
		(speedDataset as { rowLabels?: string[] }).rowLabels ?? [],
	);

	expect(darkPlugins.title!.color).toBe('#f0f6fc');
	expect(lightPlugins.title!.color).toBe('#333');
	assertChartUrls(name, artifact);
};

describe('charts and readme tables', () => {
	test('generates light and dark QuickChart URLs without Original bar squashing or inversions', () => {
		const analyzed = getAnalyzedData(benchmarkData);

		for (const [name, artifact] of analyzed) {
			assertArtifactChart(name, artifact);
		}
	});

	test('handles an artifact where every minifier failed or timed out', () => {
		const [[name, artifact]] = getAnalyzedData(allFailed);
		const config = getBarChartConfig(name, artifact, artifact.minifiedWithScores, false);
		const url = getBarChartUrl(name, artifact, artifact.minifiedWithScores, false);
		expect(config.options?.plugins?.subtitle?.text).toContain('No successful runs');
		expect(url.includes('NaN')).toBe(false);
		expect(url.includes('Infinity')).toBe(false);
	});

	test('colors rows by outcome even when a label changes', () => {
		const [[name, artifact]] = getAnalyzedData({ d3: benchmarkData.d3 });
		for (const dark of [false, true]) {
			const config = getBarChartConfig(name, artifact, artifact.minifiedWithScores, dark);
			const dataset = config.data.datasets[1] as {
				isError: boolean[];
				rowLabels: string[];
			};
			const color = config.options!.plugins!.datalabels!.color as (context: {
				dataset: typeof dataset;
				dataIndex: number;
			}) => string;
			const errors = artifact.minifiedWithScores.map(entry => !isSuccessful(entry));
			expect(dataset.isError).toStrictEqual(errors);
			dataset.rowLabels[0] = 'Best';
			dataset.rowLabels[12] = '+ error';
			expect(color({
				dataset,
				dataIndex: 0,
			})).toBe(dark ? '#f0f6fc' : '#333');
			expect(color({
				dataset,
				dataIndex: 12,
			})).toBe(dark ? '#f87171' : '#dc2626');
		}
	});

	test('keeps the artifact label but links to the actual npm package and source', () => {
		const markdown = generateBenchmarks(getAnalyzedData(benchmarkData));
		expect(markdown).toContain('[vue3 v3.5.0](https://www.npmjs.com/package/vue/v/3.5.0)');
		expect(markdown).toContain('[Source](https://unpkg.com/vue@3.5.0/dist/vue.esm-browser.js)');
		expect(markdown).toContain('[react v1.0.0](https://www.npmjs.com/package/react/v/1.0.0)');
		expect(markdown).toContain('[Source](https://unpkg.com/react@1.0.0/index.js)');
	});

	test('ranks CJS-only tools separately without making them eligible overall', () => {
		const { react, vue3 } = benchmarkData;
		const cjs = getAnalyzedData({ react });
		expect(generateOverallTable(cjs)).not.toContain('Standings by format');
		expect(getMessage([], new Map(), cjs)).not.toContain('Standings by format');

		const mixed = getAnalyzedData({
			react,
			vue3: {
				...vue3,
				minified: {
					...vue3.minified,
					'@cminify/cminify-linux-x64': allFailed.broken.minified.toolB,
					'google-closure-compiler': allFailed.broken.minified.toolA,
				},
			},
		});
		for (const output of [generateOverallTable(mixed), getMessage([], new Map(), mixed)]) {
			const [overall, formats] = output.split('Standings by format');
			expect(overall).not.toContain('[google-closure-compiler]');
			expect(overall).not.toContain('[@cminify/cminify-linux-x64]');
			expect(formats).toMatch(/CJS \(1\)\s*\|\s*ESM \(1\)/);
			for (const tool of ['@cminify/cminify-linux-x64', 'google-closure-compiler']) {
				const row = formats.split('\n').find(line => line.includes(tool));
				expect(row).toMatch(/Rank \d+, 0 wins\s*\|\s*Incomplete \(0\/1\)/);
			}
		}
	});

	test('renders overall corpus table, +% overhead, Pareto markers, and GitHub theme fragments', () => {
		const analyzed = getAnalyzedData(benchmarkData);
		const overall = generateOverallTable(analyzed);

		expect(overall).toContain('### Overall (all 12 artifacts)');
		expect(overall).toContain('oxc-minify');
		expect(overall).toContain('@swc/core');
		expect(overall).toContain('(+0.20%)');
		expect(overall).toContain('(+0.38%)');
		expect(overall).toContain('8/12');
		expect(overall).toContain('Incomplete (excluded from overall standings)');
		expect(overall).toContain('terser (11/12, 1 timeout)');
		expect(overall).toContain('google-closure-compiler (8/12, 4 timeouts)');

		const [, echarts] = analyzed.find(([name]) => name === 'echarts')!;
		const echartsTable = generateBenchmarkTable('echarts', echarts);
		expect(echartsTable).toContain('(+0.71%)');
		expect(echartsTable).toContain('(+0.52%)');
		expect(echartsTable).toContain('★');
		expect(echartsTable).toContain('13. [google-closure-compiler]');
		expect(echartsTable).toContain('Minification exceeded 10 s');

		const fullMarkdown = generateBenchmarks(analyzed);
		expect(fullMarkdown).toContain('#gh-light-mode-only');
		expect(fullMarkdown).toContain('#gh-dark-mode-only');
		expect(fullMarkdown).not.toContain('<picture>');
	});
});

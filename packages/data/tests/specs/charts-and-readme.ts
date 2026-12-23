import { describe, expect, test } from 'manten';
import type { Data } from '../../types.ts';
import { getAnalyzedData, isSuccessful } from '../../update-readme/analyzed-data.ts';
import { getBarChartConfig, getBarChartUrl } from '../../update-readme/bar-chart.ts';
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
		const analyzed = getAnalyzedData();

		for (const [name, artifact] of analyzed) {
			assertArtifactChart(name, artifact);
		}
	});

	test('handles an artifact where every minifier failed or timed out', () => {
		const allFailed: Data = {
			broken: {
				version: '0.0.1',
				filePath: '/broken.js',
				size: 1000,
				gzipSize: 400,
				minified: {
					toolA: {
						minifierPath: 'a.ts',
						version: '1.0.0',
						configHash: '0000000000',
						node: 'v26.15.1',
						result: { error: { message: 'timeout' } },
					},
					toolB: {
						minifierPath: 'b.ts',
						version: '1.0.0',
						configHash: '0000000000',
						node: 'v26.15.1',
						result: {
							error: {
								stage: 'minification',
								message: 'syntax error',
							},
						},
					},
				},
			},
		};

		const [[name, artifact]] = getAnalyzedData(allFailed);
		const config = getBarChartConfig(name, artifact, artifact.minifiedWithScores, false);
		const url = getBarChartUrl(name, artifact, artifact.minifiedWithScores, false);
		expect(config.options?.plugins?.subtitle?.text).toContain('No successful runs');
		expect(url.includes('NaN')).toBe(false);
		expect(url.includes('Infinity')).toBe(false);
	});

	test('renders overall corpus table, +% overhead, Pareto markers, and GitHub theme fragments', () => {
		const analyzed = getAnalyzedData();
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

		const fullMarkdown = generateBenchmarks(analyzed);
		expect(fullMarkdown).toContain('#gh-light-mode-only');
		expect(fullMarkdown).toContain('#gh-dark-mode-only');
		expect(fullMarkdown).not.toContain('<picture>');
	});
});

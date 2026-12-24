import { expect, test } from 'manten';
import { buildSiteData, prepareSiteData, type RawDataFile } from '../../scripts/build-data.ts';
import { getHistoryValue } from '../../src/utils/history.ts';
import { evaluateBenchmarks } from '../../src/utils/scoring.ts';

const originalArtifacts = [
	'react',
	'moment',
	'jquery',
	'vue',
	'lodash',
	'd3',
	'terser',
	'three',
	'victory',
	'echarts',
	'antd',
	'typescript',
];

const snapshot = (version: string, gzip: number, includeModules = false): RawDataFile => {
	const artifact = {
		version: '1.0.0',
		filePath: '/index.js',
		size: 5000,
		gzipSize: 2000,
		minified: {
			tool: {
				version,
				result: {
					data: {
						minifiedBytes: 2500,
						minzippedBytes: gzip,
						time: 21.125,
						medianTime: 20.012,
					},
				},
			},
		},
	};
	const raw: RawDataFile = Object.fromEntries(originalArtifacts.map(name => [name, artifact]));
	if (includeModules) {
		for (const name of ['vue3', 'valibot', 'bson', 'ethers']) {
			raw[name] = {
				...artifact,
				format: 'esm',
			};
		}
		raw.vue3.package = 'vue';
		raw.vue3.version = '3.5.48';
		raw.vue3.filePath = '/dist/vue.esm-browser.js';
	}
	return raw;
};

const prepare = (current: RawDataFile, snapshots: RawDataFile[]) => {
	const commits = snapshots.map((_, index) => ({
		sha: String(index).padStart(7, '0'),
		date: `2026-01-0${index + 1}`,
	}));
	const blobs = new Map(commits.map(({ sha }, index) => [sha, JSON.stringify(snapshots[index])]));
	return prepareSiteData(current, commits, blobs);
};

test('all 12-artifact releases stay plottable after adding four ESM artifacts', () => {
	const first = snapshot('1.0.0', 1000);
	const second = snapshot('1.1.0', 990);
	const current = snapshot('2.0.0', 980, true);
	const site = prepare(current, [first, second, current]);
	const { baselineArtifacts } = site.historyMeta;
	expect(site.artifacts).toHaveLength(16);
	expect(baselineArtifacts).toStrictEqual(originalArtifacts);
	expect(site.history.tool.map(point => getHistoryValue(point, 'minzipped', baselineArtifacts.length)))
		.toStrictEqual([12_000, 11_880, 11_760]);
	expect(site.history.tool.map(point => getHistoryValue(point, 'ratio', baselineArtifacts.length)))
		.toStrictEqual([50, 49.5, 49]);
	expect(site.artifactHistory.react.tool.map(point => getHistoryValue(point, 'minzipped', 1)))
		.toStrictEqual([1000, 990, 980]);
	expect(site.artifactHistory.vue3.tool.map(point => point.artifactVersion)).toStrictEqual(['3.5.48']);
	expect(site.artifactHistory.vue3.tool[0].time).toBe(20);
	expect(evaluateBenchmarks(site.artifacts, ['tool'], 'minzipped').champion?.completedRounds).toBe(16);
});

test('aliases link to the real package, and shallow builds keep both history scopes', () => {
	const site = prepare(snapshot('2.0.0', 980, true), []);
	const vue3 = site.artifacts.find(artifact => artifact.name === 'vue3')!;
	expect(vue3.format).toBe('esm');
	expect(vue3.npmUrl).toBe('https://www.npmjs.com/package/vue/v/3.5.48');
	expect(vue3.sourceUrl).toBe('https://unpkg.com/vue@3.5.48/dist/vue.esm-browser.js');
	expect(vue3.results.tool.data?.medianTime).toBe(20.012);
	expect(vue3.results.tool.data?.time).toBe(21.125);
	expect(site.artifacts.find(artifact => artifact.name === 'vue')?.format).toBe('cjs');
	expect(site.historyMeta.isShallow).toBe(true);
	expect(site.history.tool[0].passed).toBe(12);
	expect(site.artifactHistory.vue3.tool[0].passed).toBe(1);
});

test('deduplicates repeated snapshots and uses each release’s original size for ratios', () => {
	const first = snapshot('1.0.0', 1000);
	const next = snapshot('1.0.0', 1000);
	next.react = {
		...next.react,
		version: '2.0.0',
		gzipSize: 2500,
	};
	const partial = snapshot('1.1.0', 900);
	partial.vue = {
		...partial.vue,
		minified: {},
	};
	const site = prepare(next, [first, first, next, partial]);
	expect(site.historyMeta.rawPoints).toBe(4);
	expect(site.historyMeta.totalPoints).toBe(3);
	expect(site.artifactHistory.react.tool.map(point => getHistoryValue(point, 'ratio', 1)))
		.toStrictEqual([50, 40, 45]);
	const last = site.history.tool.at(-1)!;
	expect(last.passed).toBe(11);
	expect(getHistoryValue(last, 'minzipped', 12)).toBeNull();
	expect(getHistoryValue(last, 'ratio', 12)).toBe(45);
});

test('generated history has valid, compact data points for full and shallow checkouts', async () => {
	const site = await buildSiteData();
	const {
		history,
		historyMeta,
		artifacts,
		minifiers,
	} = site;
	expect(artifacts.length).toBeGreaterThan(0);
	expect(minifiers.length).toBeGreaterThan(0);
	expect(site.availableMetrics).toContain('minzipped');
	expect(site.availableMetrics).toContain('minified');
	expect(Object.keys(history)).toStrictEqual(minifiers.map(minifier => minifier.name));
	expect(Object.keys(site.artifactHistory)).toStrictEqual(artifacts.map(artifact => artifact.name));
	const points = Object.values(history).flat();
	expect(points.length).toBeGreaterThan(0);
	expect(points.length).toBe(historyMeta.totalPoints);
	if (!historyMeta.isShallow) {
		expect(points.length).toBeLessThan(historyMeta.rawPoints);
	}
	const averageBytes = Buffer.byteLength(JSON.stringify(history)) / points.length;
	expect(averageBytes).toBeLessThan(320);
	for (const point of points) {
		expect(Number.isFinite(Date.parse(point.date))).toBe(true);
		expect(point.version.length).toBeGreaterThan(0);
		expect(point.passed).toBeGreaterThan(0);
		expect(point.passed).toBeLessThanOrEqual(historyMeta.baselineArtifacts.length);
		expect(point.minzippedBytes).toBeGreaterThan(0);
		expect(Number.isFinite(point.time)).toBe(true);
	}
}, 20_000);

import { describe, expect, test } from 'manten';
import type { Data, Minifier } from '../../types.ts';
import { getData } from '../../data/index.ts';
import {
	SPEED_WEIGHT,
	getAnalyzedData,
	getChampion,
	getCorpusTotals,
	isEliminated,
	isHardError,
	isSuccessful,
	isTimeout,
} from '../../update-readme/analyzed-data.ts';

const liveData = getData();

const makeSuccess = (minifiedBytes: number, minzippedBytes: number, time: number): Minifier => ({
	minifierPath: 'mock.ts',
	version: '1.0.0',
	configHash: '0000000000',
	node: 'v26.15.1',
	result: {
		data: {
			minifiedBytes,
			minzippedBytes,
			time,
			runs: 5,
		},
	},
});

const makeTimeout = (): Minifier => ({
	minifierPath: 'mock.ts',
	version: '1.0.0',
	configHash: '0000000000',
	node: 'v26.15.1',
	result: {
		error: {
			message: 'timeout',
		},
	},
});

const makeError = (stage: string, message: string): Minifier => ({
	minifierPath: 'mock.ts',
	version: '1.0.0',
	configHash: '0000000000',
	node: 'v26.15.1',
	result: {
		error: {
			stage,
			message,
		},
	},
});

const omitMinifier = (source: Data, excludedName: string): Data => Object.fromEntries(
	Object.entries(source).map(([artifactName, artifact]) => [
		artifactName,
		{
			...artifact,
			minified: Object.fromEntries(
				Object.entries(artifact.minified).filter(([name]) => name !== excludedName),
			),
		},
	]),
);

describe('scoring', () => {
	test('computes scale-free score with 10x speed ≈ 1% size exchange rate', () => {
		const fixture: Data = {
			sample: {
				version: '1.0.0',
				filePath: '/index.js',
				size: 100_000,
				gzipSize: 30_000,
				minified: {
					fast: makeSuccess(40_000, 10_100, 10),
					small: makeSuccess(39_000, 10_000, 100),
				},
			},
		};

		const [[, analyzed]] = getAnalyzedData(fixture);
		const byName = new Map(
			analyzed.minifiedWithScores.map(entry => [entry.minifierName, entry]),
		);

		const fast = byName.get('fast')!;
		const small = byName.get('small')!;

		expect(fast.pctAboveSmallest).toBeCloseTo(1, 6);
		expect(fast.speedRatio).toBe(1);
		expect(fast.speedPenalty).toBe(0);
		expect(fast.score).toBeCloseTo(1, 6);

		expect(small.pctAboveSmallest).toBe(0);
		expect(small.speedRatio).toBe(10);
		expect(small.speedPenalty).toBeCloseTo(SPEED_WEIGHT * Math.log2(10), 6);
		expect(small.score).toBeCloseTo(0.996_578, 5);
		expect(analyzed.minifiedWithScores[0].minifierName).toBe('small');
	});

	test('satisfies IIA on live data.json when dropping non-champions or even fastest/smallest tools', () => {
		const baseline = getAnalyzedData(liveData);
		expect(baseline.length).toBe(12);
		expect(getChampion(baseline).champion?.name).toBe('oxc-minify');

		const dropTargets = [
			'google-closure-compiler',
			'@cminify/cminify-linux-x64',
			'terser',
			'babel-minify',
			'tedivm/jshrink',
			'uglify-js',
		];

		for (const dropped of dropTargets) {
			const subset = getAnalyzedData(omitMinifier(liveData, dropped));
			expect(getChampion(subset).champion?.name).toBe('oxc-minify');

			for (const [index, [, baseArtifact]] of baseline.entries()) {
				const [, subsetArtifact] = subset[index];
				const expectedOrder = baseArtifact.minifiedWithScores
					.filter(entry => entry.minifierName !== dropped && isSuccessful(entry))
					.map(entry => entry.minifierName);
				const actualOrder = subsetArtifact.minifiedWithScores
					.filter(isSuccessful)
					.map(entry => entry.minifierName);
				expect(actualOrder).toStrictEqual(expectedOrder);
			}
		}
	});

	test('adding an extreme slow/bloated distractor never changes rankings among existing tools', () => {
		const baseline = getAnalyzedData(liveData);
		const withDistractor: Data = Object.fromEntries(
			Object.entries(liveData).map(([name, artifact]) => [
				name,
				{
					...artifact,
					minified: {
						...artifact.minified,
						'slow-bloated-tool': makeSuccess(artifact.size * 2, artifact.gzipSize * 3, 999_999),
					},
				},
			]),
		);

		const analyzed = getAnalyzedData(withDistractor);
		for (const [index, [, baseArtifact]] of baseline.entries()) {
			const [, distractorArtifact] = analyzed[index];
			const expectedOrder = baseArtifact.minifiedWithScores
				.filter(isSuccessful)
				.map(entry => entry.minifierName);
			const actualOrder = distractorArtifact.minifiedWithScores
				.filter(entry => entry.minifierName !== 'slow-bloated-tool' && isSuccessful(entry))
				.map(entry => entry.minifierName);
			expect(actualOrder).toStrictEqual(expectedOrder);
		}
	});

	test('eliminates the echarts timeout cliff paradox', () => {
		const echartsOnly: Data = { echarts: liveData.echarts };
		const [, baseEcharts] = getAnalyzedData(echartsOnly)[0];

		// Replace echarts timeouts with slow 9,900 ms runs (simulating pre-cliff slow completions)
		const withoutTimeouts: Data = {
			echarts: {
				...liveData.echarts,
				minified: Object.fromEntries(
					Object.entries(liveData.echarts.minified).map(([name, minifier]) => (
						isTimeout(minifier.result)
							? [name, makeSuccess(1_500_000, 350_000, 9900)]
							: [name, minifier]
					)),
				),
			},
		};
		const [, slowEcharts] = getAnalyzedData(withoutTimeouts)[0];

		const baseSuccessful = baseEcharts.minifiedWithScores.filter(isSuccessful);
		const baseNames = new Set(baseSuccessful.map(entry => entry.minifierName));
		const slowSubset = slowEcharts.minifiedWithScores.filter(
			entry => baseNames.has(entry.minifierName),
		);

		expect(slowSubset.map(entry => entry.minifierName)).toStrictEqual(
			baseSuccessful.map(entry => entry.minifierName),
		);

		// Score differences between every pair of original completers stay exact
		for (const [index, entry] of baseSuccessful.entries()) {
			expect(slowSubset[index].score).toBeCloseTo(entry.score, 9);
		}
	});

	test('computes 2D Pareto frontier accurately including tie edge cases', () => {
		const fixture: Data = {
			ties: {
				version: '1.0.0',
				filePath: '/index.js',
				size: 1000,
				gzipSize: 500,
				minified: {
					'exact-tie-a': makeSuccess(400, 100, 50),
					'exact-tie-b': makeSuccess(400, 100, 50),
					'same-size-slower': makeSuccess(400, 100, 60),
					'bigger-same-time': makeSuccess(420, 110, 50),
					'bigger-faster': makeSuccess(420, 110, 20),
					'dominated-both': makeSuccess(450, 120, 30),
					'failed-tool': makeTimeout(),
				},
			},
		};

		const [[, analyzed]] = getAnalyzedData(fixture);
		expect(analyzed.paretoMinifiers.toSorted()).toStrictEqual([
			'bigger-faster',
			'exact-tie-a',
			'exact-tie-b',
		]);

		const byName = new Map(
			analyzed.minifiedWithScores.map(entry => [entry.minifierName, entry]),
		);
		expect(byName.get('same-size-slower')!.pareto).toBe(false);
		expect(byName.get('bigger-same-time')!.pareto).toBe(false);
		expect(byName.get('dominated-both')!.pareto).toBe(false);
		expect(byName.get('failed-tool')!.pareto).toBe(false);
	});

	test('computes corpus totals and corpus Pareto frontier on live data.json', () => {
		const analyzed = getAnalyzedData(liveData);
		const summary = getCorpusTotals(analyzed);

		expect(summary.artifactCount).toBe(12);
		expect(summary.totals.length).toBe(8);
		expect(summary.incomplete.length).toBe(5);

		const expectedOriginalRaw = Object.values(liveData).reduce((sum, item) => sum + item.size, 0);
		const expectedOriginalGzip = Object.values(liveData).reduce(
			(sum, item) => sum + item.gzipSize,
			0,
		);
		expect(summary.totalOriginalBytes).toBe(expectedOriginalRaw);
		expect(summary.totalOriginalGzipBytes).toBe(expectedOriginalGzip);

		const oxc = summary.totals[0];
		const swc = summary.totals[1];
		expect(oxc.minifierName).toBe('oxc-minify');
		expect(oxc.roundWins).toBe(8);
		expect(oxc.pctSizeOverhead).toBe(0);
		expect(oxc.pareto).toBe(true);

		expect(swc.minifierName).toBe('@swc/core');
		expect(swc.roundWins).toBe(4);
		expect(swc.pareto).toBe(false);
		expect(swc.totalMinzippedBytes).toBeGreaterThan(oxc.totalMinzippedBytes);
		expect(swc.totalTime).toBeGreaterThan(oxc.totalTime);

		const corpusPareto = summary.totals
			.filter(item => item.pareto)
			.map(item => item.minifierName);
		expect(corpusPareto).toStrictEqual([
			'oxc-minify',
			'@tdewolff/minify',
			'bun',
			'@cminify/cminify-linux-x64',
		]);

		// Verify direct sum against live data.json
		let oxcMinified = 0;
		let oxcMinzipped = 0;
		let oxcTime = 0;
		for (const artifact of Object.values(liveData)) {
			const { result } = artifact.minified['oxc-minify'];
			if ('data' in result) {
				oxcMinified += result.data.minifiedBytes;
				oxcMinzipped += result.data.minzippedBytes;
				oxcTime += result.data.time;
			}
		}
		expect(oxc.totalMinifiedBytes).toBe(oxcMinified);
		expect(oxc.totalMinzippedBytes).toBe(oxcMinzipped);
		expect(oxc.totalTime).toBeCloseTo(oxcTime, 9);
	});

	test('treats timeouts consistently with errors and penalizes failed rounds with last-place rank', () => {
		const analyzed = getAnalyzedData(liveData);
		const {
			champion, standings, incomplete, allStandings,
		} = getChampion(analyzed);

		expect(champion?.name).toBe('oxc-minify');
		expect(
			standings.every(
				item => item.completedRounds === 12 && item.timeouts === 0 && item.errors === 0,
			),
		).toBe(true);

		const incompleteNames = new Set(incomplete.map(item => item.name));
		expect(incompleteNames).toStrictEqual(new Set([
			'terser',
			'uglify-js',
			'google-closure-compiler',
			'tedivm/jshrink',
			'babel-minify',
		]));

		// Every 12/12 completer (including @cminify) must outrank every timed-out/failed tool
		const cminifyIndex = allStandings.findIndex(item => item.name === '@cminify/cminify-linux-x64');
		const closureIndex = allStandings.findIndex(item => item.name === 'google-closure-compiler');
		const terserIndex = allStandings.findIndex(item => item.name === 'terser');
		expect(cminifyIndex).toBe(7);
		expect(terserIndex).toBeGreaterThan(cminifyIndex);
		expect(closureIndex).toBeGreaterThan(cminifyIndex);

		// On typescript (8 ok, 5 timed out), every timed-out tool gets rank 13 (not 9)
		const typescript = analyzed.find(([name]) => name === 'typescript')![1];
		const timedOutOnTypescript = typescript.minifiedWithScores.filter(
			entry => !isSuccessful(entry),
		);
		expect(timedOutOnTypescript.length).toBe(5);
		for (const entry of timedOutOnTypescript) {
			expect(entry.rank).toBe(13);
			expect(isEliminated(entry.minifier.result)).toBe(true);
			expect(isTimeout(entry.minifier.result)).toBe(true);
			expect(isHardError(entry.minifier.result)).toBe(false);
		}
	});

	test('disqualifies a tool that wins most rounds but times out once, and handles zero completers', () => {
		const oneTimeoutFixture: Data = {
			a: {
				version: '1.0.0',
				filePath: '/a.js',
				size: 1000,
				gzipSize: 500,
				minified: {
					fastWinner: makeSuccess(300, 100, 5),
					steady: makeSuccess(350, 110, 10),
				},
			},
			b: {
				version: '1.0.0',
				filePath: '/b.js',
				size: 2000,
				gzipSize: 1000,
				minified: {
					fastWinner: makeSuccess(600, 200, 10),
					steady: makeSuccess(700, 220, 20),
				},
			},
			c: {
				version: '1.0.0',
				filePath: '/c.js',
				size: 3000,
				gzipSize: 1500,
				minified: {
					fastWinner: makeTimeout(),
					steady: makeSuccess(1000, 330, 30),
				},
			},
		};

		const result = getChampion(getAnalyzedData(oneTimeoutFixture));
		expect(result.champion?.name).toBe('steady');
		expect(result.standings.map(item => item.name)).toStrictEqual(['steady']);
		expect(result.incomplete.map(item => item.name)).toStrictEqual(['fastWinner']);

		const zeroCompletersFixture: Data = {
			a: {
				version: '1.0.0',
				filePath: '/a.js',
				size: 1000,
				gzipSize: 500,
				minified: {
					onlyError: makeError('minification', 'boom'),
					onlyTimeout: makeTimeout(),
				},
			},
		};
		const emptyResult = getChampion(getAnalyzedData(zeroCompletersFixture));
		expect(emptyResult.champion).toBeUndefined();
		expect(emptyResult.standings).toStrictEqual([]);
	});
});

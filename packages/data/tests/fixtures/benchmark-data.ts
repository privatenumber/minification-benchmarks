import type { Artifact, Data, Minifier } from '../../types.ts';

const makeMinifier = (result: Minifier['result']): Minifier => ({
	minifierPath: 'mock.ts',
	version: '1.0.0',
	configHash: '0000000000',
	node: 'v26.15.1',
	result,
});

export const success = (
	minifiedBytes: number,
	minzippedBytes: number,
	time: number,
) => makeMinifier({
	data: {
		minifiedBytes,
		minzippedBytes,
		time,
		runs: 5,
	},
});

const timeout = makeMinifier({ error: { message: 'timeout' } });
const syntaxError = makeMinifier({
	error: {
		stage: 'minification',
		message: 'syntax error',
	},
});
const validationError = makeMinifier({
	error: {
		stage: 'post-validation',
		message: 'wrong export',
	},
});

const artifact = (size: number, minified: Artifact['minified']): Artifact => ({
	version: '1.0.0',
	filePath: '/index.js',
	size,
	gzipSize: size / 4,
	minified,
});

// Synthetic measurements: the first eight rounds favor oxc, the last four favor swc.
const small = {
	'oxc-minify': success(40_000, 10_000, 10),
	'@swc/core': success(40_120, 10_057, 15),
	'@tdewolff/minify': success(41_000, 10_100, 8),
	bun: success(42_000, 10_260, 5),
	'@cminify/cminify-linux-x64': success(50_000, 12_500, 1),
	esbuild: success(40_284, 10_052, 20),
	terser: success(42_000, 10_300, 20),
	'uglify-js': success(43_000, 10_320, 30),
	'google-closure-compiler': success(44_000, 10_400, 35),
	'babel-minify': success(45_000, 10_500, 50),
	'tedivm/jshrink': success(46_000, 10_600, 40),
	'terser (no compress)': success(47_000, 11_000, 18),
	'uglify-js (no compress)': success(47_000, 11_000, 18),
};

const large = {
	...small,
	'@swc/core': success(40_000, 10_000, 9),
	'google-closure-compiler': timeout,
};

const largest = {
	...large,
	'babel-minify': timeout,
	'tedivm/jshrink': timeout,
	'uglify-js': timeout,
};

export const benchmarkData: Data = {
	react: artifact(100_000, small),
	moment: artifact(200_000, small),
	jquery: artifact(300_000, small),
	vue3: {
		...artifact(400_000, small),
		package: 'vue',
		format: 'esm',
		version: '3.5.0',
		filePath: '/dist/vue.esm-browser.js',
	},
	lodash: artifact(500_000, small),
	d3: artifact(600_000, {
		...small,
		'babel-minify': syntaxError,
		'tedivm/jshrink': syntaxError,
	}),
	terser: artifact(700_000, {
		...small,
		'babel-minify': syntaxError,
	}),
	three: artifact(800_000, {
		...small,
		'babel-minify': timeout,
	}),
	victory: artifact(900_000, {
		...large,
		'babel-minify': syntaxError,
		'tedivm/jshrink': validationError,
	}),
	echarts: artifact(1_000_000, {
		...largest,
		'tedivm/jshrink': syntaxError,
	}),
	antd: artifact(1_100_000, largest),
	typescript: artifact(1_200_000, {
		...largest,
		terser: timeout,
	}),
};

export const allFailed: Data = {
	broken: artifact(100_000, {
		toolA: timeout,
		toolB: syntaxError,
	}),
};

const freezeFixture = (value: object) => {
	Object.freeze(value);
	for (const field of Object.values(value)) {
		if (field && typeof field === 'object' && !Object.isFrozen(field)) {
			freezeFixture(field);
		}
	}
};

freezeFixture(benchmarkData);
freezeFixture(allFailed);

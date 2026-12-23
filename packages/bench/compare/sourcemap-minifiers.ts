import path from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert';
import type { MinifySubject } from '@minification-benchmarks/minifiers';
import { minifiersDirectory } from '@minification-benchmarks/minifiers/utils/minifiers-directory.ts';

const minifiersRequire = createRequire(path.join(minifiersDirectory, '..', 'package.json'));

export type SourcemapOutput = {
	code: string;
	map: string;
};

type SourcemapRunner = (input: MinifySubject) => Promise<SourcemapOutput>;

type EsbuildModule = {
	transform: (
		input: string,
		options?: Record<string, unknown>,
	) => Promise<{
		code: string;
		map: string;
	}>;
};

type OxcMinifyModule = {
	minifySync: (
		filename: string,
		sourceText: string,
		options?: {
			sourcemap?: boolean;
			module?: boolean;
		},
	) => {
		code: string;
		map?: unknown;
		errors: { message: string }[];
	};
};

type SwcModule = {
	minifySync: (
		source: string,
		options?: Record<string, unknown>,
	) => {
		code: string;
		map?: string;
	};
};

type TerserModule = {
	minify: (
		files: string,
		options?: Record<string, unknown>,
	) => Promise<{
		code?: string;
		map?: unknown;
	}>;
};

type UglifyJsModule = {
	minify: (
		files: string,
		options?: Record<string, unknown>,
	) => {
		code: string;
		map?: string;
		error?: Error;
	};
};

type BabelMinifyFunction = (
	input: string,
	minifyOptions?: undefined,
	babelOptions?: Record<string, unknown>,
) => {
	code: string;
	map?: unknown;
};

const stringifyMap = (map: unknown): string => {
	if (typeof map === 'string') {
		return map;
	}
	assert.ok(map && typeof map === 'object', 'Minifier returned an empty source map');
	return JSON.stringify(map);
};

const getRunnerKey = (minifierName: string, instance: string) => (
	instance === 'default' ? minifierName : `${minifierName} (${instance})`
);

const sourcemapRunners: Record<string, SourcemapRunner> = {
	esbuild: async ({ code, format }) => {
		const esbuild = minifiersRequire('esbuild') as EsbuildModule;
		const minified = await esbuild.transform(code, {
			minify: true,
			sourcemap: true,
			legalComments: 'none',
			treeShaking: true,
			charset: 'utf8',
			format: format === 'esm' ? 'esm' : undefined,
		});
		return {
			code: minified.code,
			map: stringifyMap(minified.map),
		};
	},

	'oxc-minify': async ({ code, filePath, format }) => {
		const oxc = minifiersRequire('oxc-minify') as OxcMinifyModule;
		const minified = oxc.minifySync(filePath, code, {
			sourcemap: true,
			module: format === 'esm',
		});
		if (minified.errors.length > 0) {
			throw new Error(minified.errors.map(error => error.message).join('\n'));
		}
		return {
			code: minified.code,
			map: stringifyMap(minified.map),
		};
	},

	'@swc/core': async ({ code, format }) => {
		const swc = minifiersRequire('@swc/core') as SwcModule;
		const minified = swc.minifySync(code, {
			ecma: 2024,
			module: format === 'esm',
			compress: true,
			mangle: true,
			sourceMap: true,
		});
		return {
			code: minified.code,
			map: stringifyMap(minified.map),
		};
	},

	terser: async ({ code, format }) => {
		const terser = minifiersRequire('terser') as TerserModule;
		const minified = await terser.minify(code, {
			ecma: 2024,
			module: format === 'esm',
			sourceMap: true,
			output: {
				comments: false,
			},
		});
		return {
			code: minified.code ?? '',
			map: stringifyMap(minified.map),
		};
	},

	'terser (no compress)': async ({ code, format }) => {
		const terser = minifiersRequire('terser') as TerserModule;
		const minified = await terser.minify(code, {
			ecma: 2024,
			module: format === 'esm',
			sourceMap: true,
			output: {
				comments: false,
			},
			compress: false,
		});
		return {
			code: minified.code ?? '',
			map: stringifyMap(minified.map),
		};
	},

	'uglify-js': async ({ code, format }) => {
		const UglifyJs = minifiersRequire('uglify-js') as UglifyJsModule;
		const minified = UglifyJs.minify(code, {
			module: format === 'esm',
			sourceMap: true,
		});
		assert.ok(!minified.error, minified.error);
		return {
			code: minified.code,
			map: stringifyMap(minified.map),
		};
	},

	'uglify-js (no compress)': async ({ code, format }) => {
		const UglifyJs = minifiersRequire('uglify-js') as UglifyJsModule;
		const minified = UglifyJs.minify(code, {
			module: format === 'esm',
			sourceMap: true,
			compress: false,
		});
		assert.ok(!minified.error, minified.error);
		return {
			code: minified.code,
			map: stringifyMap(minified.map),
		};
	},

	'babel-minify': async ({ code, format }) => {
		const babelMinify = minifiersRequire('babel-minify') as BabelMinifyFunction;
		const minified = babelMinify(code, undefined, {
			sourceMaps: true,
			sourceType: format === 'esm' ? 'module' : 'script',
			comments: false,
		});
		return {
			code: minified.code,
			map: stringifyMap(minified.map),
		};
	},
};

export const supportsSourcemap = (
	minifierName: string,
	instance = 'default',
) => Object.hasOwn(sourcemapRunners, getRunnerKey(minifierName, instance));

export const minifyWithSourcemap = async (
	minifierName: string,
	instance: string,
	input: MinifySubject,
): Promise<SourcemapOutput> => {
	const key = getRunnerKey(minifierName, instance);
	const runner = sourcemapRunners[key];
	if (!runner) {
		throw new Error(`Source map generation is not supported for "${key}"`);
	}
	return await runner(input);
};

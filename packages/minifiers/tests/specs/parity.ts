import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'manten';
import { getNativeImagePath } from 'google-closure-compiler/lib/utils.js';
import { loadArtifact } from '@minification-benchmarks/artifacts';
import { getMinifier, measureMinifier } from '../../index.ts';

test('esbuild preserves UTF-8 characters and exposes setup/teardown hooks', async () => {
	const esbuild = await getMinifier('esbuild');
	expect(typeof esbuild.setup).toBe('function');
	expect(typeof esbuild.teardown).toBe('function');

	const result = await measureMinifier(esbuild, esbuild.instances.default, {
		code: 'var greeting = "你好世界"; console.log(greeting);',
		filePath: 'utf8.js',
	});

	expect(result.code).toContain('你好世界');
	expect(result.code).not.toContain(String.raw`\u4F60`);
});

test('google-closure-compiler preserves top-level globals, UTF-8, and resolves native binary when installed', async () => {
	const nativePath = getNativeImagePath();
	if (process.platform === 'linux' || (process.platform === 'darwin' && process.arch === 'arm64')) {
		expect(typeof nativePath).toBe('string');
		await fs.access(nativePath!);
	}

	const closure = await getMinifier('google-closure-compiler');
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'closure-parity-'));
	try {
		const filePath = path.join(directory, 'sample.js');
		const code = 'var topLevelGlobal = "你好世界"; function topLevelFn(longParam) { return longParam + topLevelGlobal; } console.log(topLevelFn(1));\n';
		await fs.writeFile(filePath, code);

		const result = await measureMinifier(closure, closure.instances.default, {
			code,
			filePath,
		});

		expect(result.code).toContain('topLevelGlobal');
		expect(result.code).toContain('topLevelFn');
		expect(result.code).toContain('你好世界');
	} finally {
		await fs.rm(directory, {
			recursive: true,
			force: true,
		});
	}
}, 10_000);

test('Closure bounds verbose errors but keeps the first diagnostic and summary', async () => {
	const closure = await getMinifier('google-closure-compiler');
	const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'closure-error-'));
	try {
		const filePath = path.join(directory, 'invalid.js');
		const code = `const invalid = ; // ${'界'.repeat(50_000)}\n`;
		await fs.writeFile(filePath, code);

		const error = await measureMinifier(closure, closure.instances.default, {
			code,
			filePath,
		}).catch((error_: unknown) => error_);

		assert.ok(error instanceof Error);
		expect(Buffer.byteLength(error.message)).toBeLessThanOrEqual(4096);
		expect(error.message).toContain('JSC_PARSE_ERROR');
		expect(error.message).toMatch(/\d+ bytes omitted/);
		expect(error.message).toContain('1 error(s)');
		expect(error.message).not.toContain('\uFFFD');
	} finally {
		await fs.rm(directory, {
			recursive: true,
			force: true,
		});
	}
}, 10_000);

test('swc and terser target modern ECMAScript and uglify-js preserves strict directive', async () => {
	const [swc, terser, uglifyJs] = await Promise.all([
		getMinifier('swc'),
		getMinifier('terser'),
		getMinifier('uglify-js'),
	]);

	const nullishSample = 'function f(a) { return a === null || a === undefined ? 1 : a; } console.log(f(null));';
	const terserOutput = await terser.instances.default({
		code: nullishSample,
		filePath: 'nullish.js',
	});
	expect(terserOutput).toContain('??');

	const swcOutput = await swc.instances.default({
		code: 'var obj = { foo: function() { return 1; } }; console.log(obj.foo());',
		filePath: 'modern.js',
	});
	expect(swcOutput).toContain('console.log');

	const strictSample = '"use strict"; function f() { return 1; } console.log(f());';
	const uglifyOutput = await uglifyJs.instances.default({
		code: strictSample,
		filePath: 'strict.js',
	});
	expect(uglifyOutput.startsWith('"use strict";')).toBe(true);
});

test('bun and tdewolff-minify strip //! legal comments on moment after artifact unpreserving', async () => {
	const [moment, bun, tdewolff] = await Promise.all([
		loadArtifact('moment'),
		getMinifier('bun'),
		getMinifier('tdewolff-minify'),
	]);

	expect(moment.code).not.toContain('//!');

	const [bunOutput, tdewolffOutput] = await Promise.all([
		bun.instances.default({
			code: moment.code,
			filePath: moment.fullFilePath,
		}),
		tdewolff.instances.default({
			code: moment.code,
			filePath: moment.fullFilePath,
		}),
	]);

	expect(bunOutput).not.toContain('//!');
	expect(bunOutput).not.toContain('Tim Wood');
	expect(tdewolffOutput).not.toContain('//!');
	expect(tdewolffOutput).not.toContain('Tim Wood');
}, 15_000);

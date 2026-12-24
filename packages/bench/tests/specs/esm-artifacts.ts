import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'manten';
import {
	importString,
	loadArtifact,
} from '@minification-benchmarks/artifacts';
import { Artifact } from '@minification-benchmarks/artifacts/utils/artifact.ts';
import { getMinifier, measureMinifier } from '@minification-benchmarks/minifiers';

test('importString evaluates ESM with modern syntax and isolates module cache', async () => {
	const first = await importString<{
		default: number;
		compute: (input?: { count?: number }) => bigint;
	}>(`
		class Box {
			#value;
			static offset = 1n;
			static {
				this.offset += 1n;
			}
			constructor(value) {
				this.#value = value;
			}
			read() {
				return #value in this ? BigInt(this.#value) + Box.offset : 0n;
			}
		}
		export const compute = (input) => new Box(input?.count ?? 40).read();
		export default 42;
	`);
	expect(first.default).toBe(42);
	expect(first.compute()).toBe(42n);
	expect(first.compute({ count: 10 })).toBe(12n);

	const second = await importString('export const id = {};');
	const third = await importString('export const id = {};');
	expect(second.id).not.toBe(third.id);
}, 5000);

test('importString removes temporary directory on evaluation failure', async () => {
	const error = await importString('throw new Error(import.meta.url);').catch(
		(error_: unknown) => error_,
	);
	assert.ok(error instanceof Error);
	const temporaryDirectory = path.dirname(fileURLToPath(error.message));
	await expect(fs.access(temporaryDirectory)).rejects.toThrow('ENOENT');
}, 5000);

test('Artifact validates ESM code via importString', async () => {
	const artifact = new Artifact({
		package: 'example-esm',
		filePath: '/index.mjs',
		format: 'esm',
	});
	artifact.code = 'export const answer = 42;';
	let observed: unknown;
	artifact.loadTest = async () => ({
		run: (exported) => {
			observed = (exported as { answer: number }).answer;
		},
	});
	await artifact.validate();
	expect(observed).toBe(42);
}, 5000);

test('modern ESM artifacts pre-validate and pass esbuild, swc, and oxc-minify', async () => {
	const artifactNames = ['vue3', 'valibot', 'bson', 'ethers'];
	const minifiers = await Promise.all([
		getMinifier('esbuild'),
		getMinifier('swc'),
		getMinifier('oxc-minify'),
	]);

	for (const artifactName of artifactNames) {
		const artifact = await loadArtifact(artifactName);
		expect(artifact.format).toBe('esm');
		await artifact.validate();

		for (const minifier of minifiers) {
			const { code } = await measureMinifier(minifier, minifier.instances.default, {
				code: artifact.code,
				filePath: artifact.fullFilePath,
				format: artifact.format,
			});
			expect(code.length).toBeLessThan(artifact.code.length);
			await artifact.validate(code);
		}
	}
}, 20_000);

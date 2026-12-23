import assert from 'node:assert/strict';
import { expect, test } from 'manten';
import { getNativeImagePath } from 'google-closure-compiler/lib/utils.js';
import { semanticsCases } from '../../semantics/cases.ts';
import { formatSemanticsMarkdown } from '../../semantics/format.ts';
import {
	runCaseForMinifier,
	runSemanticsMatrix,
	verifyBaselineCases,
} from '../../semantics/runner.ts';
import type { SemanticsCase } from '../../semantics/types.ts';

test('semantics suite defines 18 unique cases that pass unminified', async () => {
	expect(semanticsCases.length).toBe(18);
	const ids = new Set(semanticsCases.map(semanticsCase => semanticsCase.id));
	expect(ids.size).toBe(18);
	await verifyBaselineCases(semanticsCases);
}, 5000);

test('runCaseForMinifier classifies pass, fail, and parse-error accurately', async () => {
	const sampleCase: SemanticsCase = {
		id: 'sample',
		title: 'Sample',
		category: 'core-safety',
		description: 'Sample case',
		format: 'cjs',
		code: 'module.exports = (value) => value + 1;',
		verify: (exported) => {
			assert.equal((exported as (value: number) => number)(41), 42);
		},
	};

	const passed = await runCaseForMinifier(
		async ({ code }) => code,
		sampleCase,
		'sample.js',
	);
	expect(passed.status).toBe('pass');

	const wrongBehavior = await runCaseForMinifier(
		async () => 'module.exports = (value) => value + 2;',
		sampleCase,
		'sample.js',
	);
	expect(wrongBehavior.status).toBe('fail');
	expect(wrongBehavior.error).toContain('expected 42, got 43');

	const brokenOutput = await runCaseForMinifier(
		async () => 'module.exports = ( =>',
		sampleCase,
		'sample.js',
	);
	expect(brokenOutput.status).toBe('fail');

	const parseError = await runCaseForMinifier(
		async () => {
			throw new SyntaxError('Unexpected token');
		},
		sampleCase,
		'sample.js',
	);
	expect(parseError.status).toBe('parse-error');
	expect(parseError.error).toContain('Unexpected token');

	const emptyOutput = await runCaseForMinifier(
		async () => '',
		sampleCase,
		'sample.js',
	);
	expect(emptyOutput.status).toBe('parse-error');
	expect(emptyOutput.error).toContain('Empty output');
}, 5000);

test('semantics matrix runs Closure when the native image is installed', async () => {
	if (!getNativeImagePath()) {
		return;
	}
	const [report] = await runSemanticsMatrix({
		minifiers: ['google-closure-compiler'],
		cases: [semanticsCases[0]],
	});
	expect(report.skippedReason).toBeUndefined();
	expect(report.results.map(result => result.caseId)).toStrictEqual([semanticsCases[0].id]);
}, 10_000);

test('semantics matrix verifies core safety and modern syntax invariants on modern minifiers', async () => {
	const reports = await runSemanticsMatrix({
		minifiers: ['esbuild', 'swc', 'oxc-minify', 'terser'],
	});

	const byDisplayName = new Map(reports.map(report => [report.displayName, report]));
	expect(byDisplayName.has('esbuild')).toBe(true);
	expect(byDisplayName.has('@swc/core')).toBe(true);
	expect(byDisplayName.has('oxc-minify')).toBe(true);
	expect(byDisplayName.has('terser')).toBe(true);
	expect(byDisplayName.has('terser (no compress)')).toBe(true);

	const nonStrictCaseIds = semanticsCases
		.filter(semanticsCase => semanticsCase.category !== 'strict-spec')
		.map(semanticsCase => semanticsCase.id);

	// esbuild and terser (no compress) preserve all 17 core-safety and modern-syntax cases
	for (const displayName of ['esbuild', 'terser (no compress)']) {
		const report = byDisplayName.get(displayName)!;
		const statusById = new Map(report.results.map(result => [result.caseId, result.status]));
		for (const caseId of nonStrictCaseIds) {
			expect(statusById.get(caseId)).toBe('pass');
		}
	}

	// All modern minifiers preserve modern ES2020-ES2024 syntax and core runtime safety
	const modernAndSharedCoreIds = [
		'direct-eval',
		'optional-chaining',
		'nullish-coalescing',
		'private-class-fields',
		'class-static-blocks',
		'bigint',
		'unicode-and-regex',
		'asi-edge-cases',
		'try-catch-finally',
		'for-let-closure',
		'pure-annotations',
		'getters-and-proxy',
		'with-statement',
		'sparse-arrays',
		'numeric-separators-logical-assign',
	];

	for (const displayName of ['esbuild', '@swc/core', 'oxc-minify', 'terser']) {
		const report = byDisplayName.get(displayName)!;
		const statusById = new Map(report.results.map(result => [result.caseId, result.status]));
		for (const caseId of modernAndSharedCoreIds) {
			expect(statusById.get(caseId)).toBe('pass');
		}
	}

	const markdown = formatSemanticsMarkdown(reports, semanticsCases);
	expect(markdown).toContain('# JavaScript Semantics Correctness Matrix');
	expect(markdown).toContain('**Score**');
	expect(markdown).toContain('esbuild');
	expect(markdown).toContain('oxc-minify');
}, 15_000);

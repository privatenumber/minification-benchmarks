import { expect, test } from 'manten';
import { unpreserveComments } from '../../utils/unpreserve-comments.ts';

test('returns original string reference when no preserved comments exist', () => {
	const code = '/* plain comment */\n// line comment\nconst x = 1;\n';
	expect(unpreserveComments(code)).toBe(code);
});

test('preserves hashbang and HTML comments and UTF-16 spans', () => {
	const code = '#!/usr/bin/env node\n<!-- @license untouched\nconst text = "😀漢字"; /*! remove */\n//! legal';
	expect(unpreserveComments(code)).toBe(
		'#!/usr/bin/env node\n<!-- @license untouched\nconst text = "😀漢字"; /* remove */\n// legal',
	);
});

test('unpreserves /*! and /**! block comments', () => {
	expect(unpreserveComments('/*! banner */\n/**! jsdoc banner */\nconst x = 1;')).toBe(
		'/* banner */\n/** jsdoc banner */\nconst x = 1;',
	);
});

test('unpreserves //! single-line legal comments', () => {
	const code = '//! moment.js\n//! version : 2.29.1\n//!! double bang\nconst x = 1;';
	expect(unpreserveComments(code)).toBe(
		'// moment.js\n// version : 2.29.1\n// double bang\nconst x = 1;',
	);
});

test('unpreserves @license and @preserve tags in block, JSDoc, and line comments', () => {
	const code = [
		'/** @license MIT */',
		'/*',
		'object-assign',
		'@license MIT',
		'*/',
		'/** @preserve keep me */',
		'/* @PRESERVE uppercase */',
		'// @license inline',
		'// @preserve inline',
		'const x = 1;',
	].join('\n');

	const result = unpreserveComments(code);
	expect(result).not.toMatch(/@(?:license|preserve)/i);
	expect(result).toContain('/** license MIT */');
	expect(result).toContain('license MIT');
	expect(result).toContain('/** preserve keep me */');
	expect(result).toContain('/* PRESERVE uppercase */');
	expect(result).toContain('// license inline');
	expect(result).toContain('// preserve inline');
});

test('neutralizes @cc_on anywhere in comments but not in literals', () => {
	const literals = [
		'const text = "/* @cc_on */ // @CC_ON";',
		'const template = `/*@cc_on*/`;',
		'const pattern = /[//!@cc_on]/gi;',
	].join('\n');

	expect(unpreserveComments([
		'/*@cc_on @*/',
		'/** prefix@CC_ONsuffix and @Cc_On */',
		'// @cc_on',
		literals,
	].join('\n'))).toBe([
		'/* cc_on @*/',
		'/** prefixCC_ONsuffix and Cc_On */',
		'// cc_on',
		literals,
	].join('\n'));
});

test('preserves regex literals after a line break following return, throw or a block', () => {
	for (const prefix of ['return', 'throw', 'if (flag) {}']) {
		const code = `function f() { ${prefix}\n/foo[//!@cc_on]/g.test(value); }`;
		expect(unpreserveComments(`${code} /*! strip */`)).toBe(`${code} /* strip */`);
	}
});

test('neutralizes /*@ while preserving pure annotations for AST minifiers', () => {
	const code = '/*@internal*/ var a = /*@__PURE__*/create(); /*!@combo*/ /*@preserve keep*/';
	expect(unpreserveComments(code)).toBe(
		'/* @internal*/ var a = /* @__PURE__*/create(); /* @combo*/ /* preserve keep*/',
	);
});

test('does not corrupt string literals or URLs containing comment-like markers', () => {
	const code = [
		'const url = "https://!example.com/path";',
		'const block = "/*! not a comment */ /*@foo*/ /** @preserve @license */";',
		'const single = \'//! not a comment /*! nope */ /*@bar*/ @license @preserve\';',
		String.raw`const escaped = "quote \" /*! still string */ \" end";`,
	].join('\n');

	expect(unpreserveComments(code)).toBe(code);
});

test('preserves template literal text while unpreserving comments inside expressions', () => {
	const code = 'const s = `//! keep ${/* @preserve strip */ `/*@nested*/ /*! keep */`} /*! keep */`;';
	expect(unpreserveComments(code)).toBe(
		'const s = `//! keep ${/* preserve strip */ `/*@nested*/ /*! keep */`} /*! keep */`;',
	);
});

test('does not corrupt regular expression literals and still unpreserves comments after division', () => {
	const code = [
		String.raw`const terserRule = /@preserve|@copyright|@lic|@cc_on|^\**!/i;`,
		String.raw`const bangRe = /\/\/!|\/\*!|\/\*@/;`,
		String.raw`const charClassRe = /[a/b]\/\*!@preserve/;`,
		String.raw`if (cond) /\/\*!/.test(s);`,
		String.raw`function f() { return /\/\/!/; }`,
		'const ratio = a / b /*! strip after division */;',
		'const propDiv = obj.return / 2 /*! strip after member */;',
		'const callDiv = obj.if(x) / 2 //! strip after member call',
	].join('\n');

	expect(unpreserveComments(code)).toBe([
		String.raw`const terserRule = /@preserve|@copyright|@lic|@cc_on|^\**!/i;`,
		String.raw`const bangRe = /\/\/!|\/\*!|\/\*@/;`,
		String.raw`const charClassRe = /[a/b]\/\*!@preserve/;`,
		String.raw`if (cond) /\/\*!/.test(s);`,
		String.raw`function f() { return /\/\/!/; }`,
		'const ratio = a / b /* strip after division */;',
		'const propDiv = obj.return / 2 /* strip after member */;',
		'const callDiv = obj.if(x) / 2 // strip after member call',
	].join('\n'));
});

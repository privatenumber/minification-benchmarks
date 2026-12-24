import assert from 'node:assert';
import UglifyJs from 'uglify-js';
import { createMinifier } from '../utils/create-minifier.ts';

export default createMinifier(
	'uglify-js',
	{
		default: ({ code, format }) => {
			// UglifyJS defaults `module` to true when omitted, which assumes strict ES
			// module semantics and strips top-level `"use strict";` from CJS/UMD scripts.
			const minified = UglifyJs.minify(code, {
				module: format === 'esm',
				sourceMap: false,
			});

			assert.ok(!minified.error, minified.error);

			return minified.code;
		},
		'no compress': ({ code, format }) => {
			const minified = UglifyJs.minify(code, {
				module: format === 'esm',
				sourceMap: false,
				compress: false,
			});

			assert.ok(!minified.error, minified.error);

			return minified.code;
		},
	},
);

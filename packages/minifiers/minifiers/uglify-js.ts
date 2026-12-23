import assert from 'node:assert';
import UglifyJs from 'uglify-js';
import { createMinifier } from '../utils/create-minifier.ts';

export default createMinifier(
	'uglify-js',
	{
		default: ({ code }) => {
			// UglifyJS defaults `module` to true when omitted, which assumes strict ES
			// module semantics and strips top-level `"use strict";` from CJS/UMD scripts.
			const minified = UglifyJs.minify(code, {
				module: false,
				sourceMap: false,
			});

			assert.ok(!minified.error, minified.error);

			return minified.code;
		},
		'no compress': ({ code }) => {
			const minified = UglifyJs.minify(code, {
				module: false,
				sourceMap: false,
				compress: false,
			});

			assert.ok(!minified.error, minified.error);

			return minified.code;
		},
	},
);

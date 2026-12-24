import { minifySync } from '@swc/core';
import { createMinifier } from '../utils/create-minifier.ts';

export default createMinifier(
	'@swc/core',
	{
		default: ({ code, format }) => {
			// Sync API avoids libuv threadpool scheduling overhead; ecma: 2024 is the
			// highest target @swc/core accepts without panicking in swc_ecma_minifier.
			const minified = minifySync(code, {
				compress: true,
				mangle: true,
				ecma: 2024,
				module: format === 'esm',
				sourceMap: false,
			});

			return minified.code;
		},
	},
);

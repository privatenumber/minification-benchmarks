import { minify } from 'terser';
import { createMinifier } from '../utils/create-minifier.ts';

export default createMinifier(
	'terser',
	{
		default: async ({ code, format }) => {
			const minified = await minify(code, {
				ecma: 2024,
				module: format === 'esm',
				sourceMap: false,
				output: {
					comments: false,
				},
			});

			return minified.code!;
		},
		'no compress': async ({ code, format }) => {
			const minified = await minify(code, {
				ecma: 2024,
				module: format === 'esm',
				sourceMap: false,
				output: {
					comments: false,
				},
				compress: false,
			});

			return minified.code!;
		},
	},
);

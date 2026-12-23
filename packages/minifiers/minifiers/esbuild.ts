import esbuild from 'esbuild';
import { createMinifier } from '../utils/create-minifier.ts';

export default createMinifier(
	'esbuild',
	{
		default: async ({ code, format }) => {
			const minified = await esbuild.transform(code, {
				minify: true,
				sourcemap: false,
				legalComments: 'none',
				treeShaking: true,
				charset: 'utf8',
				format: format === 'esm' ? 'esm' : undefined,
			});

			return minified.code;
		},
	},
	{
		executionModel: 'subprocess',
		setup: async () => {
			// Start and warm the Go --service process before timing begins.
			await esbuild.transform('');
		},
		teardown: async () => {
			await esbuild.stop();
		},
	},
);

import { minify } from '@tdewolff/minify';
import { createMinifier } from '../utils/create-minifier.ts';

export default createMinifier(
	'@tdewolff/minify',
	{
		default: async ({ code, format }) => minify(
			format === 'esm' ? 'module' : 'application/javascript',
			code,
		),
	},
);

import { minifySync } from 'oxc-minify';
import { createMinifier } from '../utils/create-minifier.ts';

export default createMinifier(
	'oxc-minify',
	{
		default: ({ filePath, code, format }) => {
			// async version spawns a thread, which can be slower
			const minified = minifySync(filePath, code, { module: format === 'esm' });
			if (minified.errors.length > 0) {
				throw new Error(minified.errors.map(error => error.message).join('\n'));
			}
			return minified.code;
		},
	},
);

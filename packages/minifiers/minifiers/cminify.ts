import path from 'node:path';
import { createMinifier } from '../utils/create-minifier.ts';
import { runMinifier } from '../utils/run-minifier.ts';

const executable = path.join(import.meta.dirname, '../node_modules/.bin/cminify');

export default createMinifier(
	'@cminify/cminify-linux-x64',
	{
		default: async ({ code }) => runMinifier(executable, ['js', '-'], { input: code }),
	},
);

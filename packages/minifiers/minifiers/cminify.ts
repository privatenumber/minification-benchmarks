import { fileURLToPath } from 'node:url';
import { createMinifier } from '../utils/create-minifier.ts';
import { runMinifier } from '../utils/run-minifier.ts';

const executable = fileURLToPath(new URL('../node_modules/.bin/cminify', import.meta.url));

export default createMinifier(
	'@cminify/cminify-linux-x64',
	{
		default: async ({ code }) => runMinifier(executable, ['js', '-'], { input: code }),
	},
	{ executionModel: 'subprocess' },
);

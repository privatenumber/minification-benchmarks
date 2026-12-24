import { fileURLToPath } from 'node:url';
import { createMinifier } from '../utils/create-minifier.ts';
import { runMinifier } from '../utils/run-minifier.ts';

const bunPath = fileURLToPath(new URL('../node_modules/.bin/bun', import.meta.url));

export default createMinifier(
	'bun',
	{
		default: async ({ filePath }) => runMinifier(
			bunPath,
			['build', '--no-bundle', '--minify', '--env=disable', filePath],
		),
	},
	{ executionModel: 'subprocess' },
);

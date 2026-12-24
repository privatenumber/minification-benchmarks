import path from 'node:path';
import { createMinifier } from '../../utils/create-minifier.ts';
import { runMinifier } from '../../utils/run-minifier.ts';

const jshrinkPath = path.join(import.meta.dirname, 'jshrink.php');

export default createMinifier(
	'tedivm/jshrink',
	{
		default: async ({ code }) => runMinifier('php', [jshrinkPath], {
			input: code,
		}),
	},
);

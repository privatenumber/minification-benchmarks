import { fileURLToPath } from 'node:url';
import { createMinifier } from '../../utils/create-minifier.ts';
import { runMinifier } from '../../utils/run-minifier.ts';

const jshrinkPath = fileURLToPath(new URL('jshrink.php', import.meta.url));

export default createMinifier(
	'tedivm/jshrink',
	{
		default: async ({ code }) => runMinifier('php', [jshrinkPath], {
			input: code,
		}),
	},
	{ executionModel: 'subprocess' },
);

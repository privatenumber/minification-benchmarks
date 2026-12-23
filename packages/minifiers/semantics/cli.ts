import { parseArgs } from 'node:util';
import { semanticsCases } from './cases.ts';
import { formatSemanticsMarkdown } from './format.ts';
import { runSemanticsMatrix } from './runner.ts';

const { values } = parseArgs({
	options: {
		json: {
			type: 'boolean',
			default: false,
		},
		minifier: {
			type: 'string',
			multiple: true,
			short: 'm',
		},
	},
});

const reports = await runSemanticsMatrix({
	minifiers: values.minifier,
});

const output = values.json
	? JSON.stringify(reports, null, '\t')
	: formatSemanticsMarkdown(reports, semanticsCases);

process.stdout.write(`${output}\n`);

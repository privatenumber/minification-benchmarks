import type {
	CaseStatus,
	MinifierSemanticsReport,
	SemanticsCase,
} from './types.ts';

const statusBadge: Record<CaseStatus, string> = {
	pass: 'pass',
	fail: 'FAIL',
	'parse-error': 'PARSE',
};

const escapeCell = (text: string) => text.replaceAll('|', String.raw`\|`).replaceAll('\n', ' ');

const renderMarkdownTable = (
	headers: string[],
	rows: string[][],
	alignments: Array<'left' | 'center' | 'right'>,
) => {
	const alignmentRule = {
		left: ':---',
		center: ':---:',
		right: '---:',
	};
	const lines = [
		`| ${headers.map(escapeCell).join(' | ')} |`,
		`| ${alignments.map(alignment => alignmentRule[alignment]).join(' | ')} |`,
		...rows.map(row => `| ${row.map(escapeCell).join(' | ')} |`),
	];
	return lines.join('\n');
};

const buildFailureNotes = (
	activeReports: MinifierSemanticsReport[],
	caseMap: Map<string, SemanticsCase>,
) => {
	const notes: string[] = [];
	for (const report of activeReports) {
		const failures = report.results.filter(result => result.status !== 'pass');
		if (failures.length === 0) {
			continue;
		}
		notes.push(`- **${report.displayName}** (${report.passed}/${report.total}):`);
		for (const failure of failures) {
			const semanticsCase = caseMap.get(failure.caseId);
			const label = semanticsCase ? semanticsCase.title : failure.caseId;
			notes.push(`  - \`${failure.caseId}\` (${label}) [${statusBadge[failure.status]}]: ${failure.error ?? 'failed'}`);
		}
	}
	return notes;
};

export const formatSemanticsMarkdown = (
	reports: MinifierSemanticsReport[],
	cases: SemanticsCase[],
) => {
	const activeReports = reports.filter(report => !report.skippedReason);
	const skippedReports = reports.filter(report => Boolean(report.skippedReason));
	const caseMap = new Map(cases.map(semanticsCase => [semanticsCase.id, semanticsCase]));

	const headers = [
		'#',
		'Edge Case',
		'Category',
		...activeReports.map(report => report.displayName),
	];
	const alignments: Array<'left' | 'center' | 'right'> = [
		'right',
		'left',
		'left',
		...activeReports.map(() => 'center' as const),
	];

	const rows = cases.map((semanticsCase, index) => [
		String(index + 1),
		semanticsCase.title,
		semanticsCase.category,
		...activeReports.map((report) => {
			const result = report.results.find(item => item.caseId === semanticsCase.id);
			return result ? statusBadge[result.status] : '-';
		}),
	]);

	rows.push([
		'',
		'**Score**',
		'',
		...activeReports.map(report => `**${report.passed} / ${report.total}**`),
	]);

	const sections = [
		'# JavaScript Semantics Correctness Matrix',
		'',
		`Node ${process.version} | Legend: \`pass\` = preserved, \`FAIL\` = wrong runtime output or broken codegen, \`PARSE\` = minifier error / unsupported syntax.`,
		'',
		renderMarkdownTable(headers, rows, alignments),
	];

	const failureNotes = buildFailureNotes(activeReports, caseMap);
	if (failureNotes.length > 0) {
		sections.push('', '## Failures & Divergences', '', ...failureNotes);
	}

	if (skippedReports.length > 0) {
		sections.push(
			'',
			'## Skipped on This Platform',
			'',
			...skippedReports.map(report => `- \`${report.displayName}\`: ${report.skippedReason}`),
		);
	}

	return sections.join('\n');
};

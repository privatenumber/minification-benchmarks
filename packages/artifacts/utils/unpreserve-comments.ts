import { parseSync, rawTransferSupported } from 'oxc-parser';

// Terser and UglifyJS match @cc_on even when it is part of a larger word.
const preservedTagPattern = /@(?=cc_on)|(?<![\w$])@(?=(?:license|preserve)\b)/gi;
const blockLeadingBangPattern = /^(\**)!+/;
const lineLeadingBangPattern = /^\/\/!+/;
const useRawTransfer = rawTransferSupported();

const unpreserveLineComment = (comment: string) => (
	comment
		.replace(lineLeadingBangPattern, '//')
		.replaceAll(preservedTagPattern, '')
);

const unpreserveBlockComment = (comment: string) => {
	if (!comment.endsWith('*/') || comment.length < 4) {
		return comment;
	}

	let body = comment.slice(2, -2).replace(blockLeadingBangPattern, '$1');

	// Neutralize /*@ (preserved unconditionally by jshrink) while keeping
	// pure annotations such as /* @__PURE__*/ recognizable to AST minifiers.
	if (body.startsWith('@')) {
		body = ` ${body}`;
	}

	body = body.replaceAll(preservedTagPattern, '');

	return `/*${body}*/`;
};

export const unpreserveComments = (
	code: string,
) => {
	const { comments } = parseSync('input.js', code, {
		lang: 'js',
		sourceType: 'unambiguous',
		rawTransfer: useRawTransfer,
	});

	let lastFlushed = 0;
	let chunks: string[] | undefined;

	for (const { start, end, type } of comments) {
		const original = code.slice(start, end);
		const updated = type === 'Block'
			? (original.startsWith('/*') ? unpreserveBlockComment(original) : original)
			: (original.startsWith('//') ? unpreserveLineComment(original) : original);

		if (updated !== original) {
			chunks ??= [];
			chunks.push(code.slice(lastFlushed, start), updated);
			lastFlushed = end;
		}
	}

	if (!chunks) {
		return code;
	}

	chunks.push(code.slice(lastFlushed));
	return chunks.join('');
};

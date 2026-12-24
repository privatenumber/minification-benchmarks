// Terser and UglifyJS match @cc_on even when it is part of a larger word.
const preservedTagPattern = /@(?=cc_on)|(?<![\w$])@(?=(?:license|preserve)\b)/gi;
const blockLeadingBangPattern = /^(\**)!+/;
const lineLeadingBangPattern = /^\/\/!+/;

const regexPrefixKeywords = new Set([
	'return',
	'case',
	'throw',
	'delete',
	'void',
	'typeof',
	'yield',
	'await',
	'in',
	'instanceof',
	'new',
	'of',
	'do',
	'else',
	'export',
	'default',
	'extends',
]);

const statementParenKeywords = new Set([
	'if',
	'while',
	'for',
	'with',
]);

const blockHeaderKeywords = new Set([
	'else',
	'do',
	'try',
	'finally',
	'export',
]);

type ScannerState = {
	index: number;
	expectRegex: boolean;
	afterDot: boolean;
	lastKeyword: string;
	lastWasBlockHeader: boolean;
	parenRegexStack: boolean[];
	braceStack: ('template' | 'block' | 'expr')[];
};

const isLineTerminator = (char: string | undefined) => (
	char === '\n'
	|| char === '\r'
	|| char === '\u2028'
	|| char === '\u2029'
);

const isWhitespace = (char: string | undefined) => (
	char === ' '
	|| char === '\t'
	|| char === '\n'
	|| char === '\r'
	|| char === '\v'
	|| char === '\f'
	|| char === '\u00A0'
	|| char === '\uFEFF'
	|| char === '\u2028'
	|| char === '\u2029'
);

const isDigit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9';

const isIdentifierStart = (char: string | undefined) => {
	if (char === undefined) {
		return false;
	}
	if (
		(char >= 'a' && char <= 'z')
		|| (char >= 'A' && char <= 'Z')
		|| char === '_'
		|| char === '$'
		|| char === '\\'
	) {
		return true;
	}
	const codePoint = char.codePointAt(0)!;
	return codePoint >= 0x80 && !isWhitespace(char);
};

const isIdentifierPart = (char: string | undefined) => (
	isIdentifierStart(char)
	|| isDigit(char)
);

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

const scanString = (code: string, start: number, quote: string) => {
	let index = start + 1;
	while (index < code.length) {
		const char = code[index];
		if (char === '\\') {
			index += 2;
			continue;
		}
		if (char === quote) {
			return index + 1;
		}
		index += 1;
	}
	return index;
};

const scanTemplateChunk = (code: string, start: number) => {
	let index = start;
	while (index < code.length) {
		const char = code[index];
		if (char === '\\') {
			index += 2;
			continue;
		}
		if (char === '`') {
			return {
				nextIndex: index + 1,
				hasExpression: false,
			};
		}
		if (char === '$' && code[index + 1] === '{') {
			return {
				nextIndex: index + 2,
				hasExpression: true,
			};
		}
		index += 1;
	}
	return {
		nextIndex: index,
		hasExpression: false,
	};
};

const scanRegex = (code: string, start: number) => {
	let index = start + 1;
	let inCharClass = false;

	while (index < code.length) {
		const char = code[index];
		if (char === '\\') {
			index += 2;
			continue;
		}
		if (char === '[') {
			inCharClass = true;
			index += 1;
			continue;
		}
		if (char === ']') {
			inCharClass = false;
			index += 1;
			continue;
		}
		if (char === '/' && !inCharClass) {
			index += 1;
			while (index < code.length && isIdentifierPart(code[index])) {
				index += 1;
			}
			return index;
		}
		if (isLineTerminator(char)) {
			return index;
		}
		index += 1;
	}
	return index;
};

const scanNumber = (code: string, start: number) => {
	let index = start;
	while (index < code.length) {
		const char = code[index];
		const nextChar = code[index + 1];
		if ((char === 'e' || char === 'E') && (nextChar === '+' || nextChar === '-')) {
			index += 2;
			continue;
		}
		if (isIdentifierPart(char) || char === '.') {
			index += 1;
			continue;
		}
		break;
	}
	return index;
};

const scanLineCommentEnd = (code: string, start: number) => {
	let index = start + 2;
	while (index < code.length && !isLineTerminator(code[index])) {
		index += 1;
	}
	return index;
};

const scanBlockCommentEnd = (code: string, start: number) => {
	const closeIndex = code.indexOf('*/', start + 2);
	return closeIndex === -1 ? code.length : closeIndex + 2;
};

const setValueState = (state: ScannerState, nextIndex: number) => {
	state.index = nextIndex;
	state.expectRegex = false;
	state.afterDot = false;
	state.lastKeyword = '';
	state.lastWasBlockHeader = false;
};

const advanceTemplate = (code: string, state: ScannerState, start: number) => {
	const { nextIndex, hasExpression } = scanTemplateChunk(code, start);
	setValueState(state, nextIndex);
	if (hasExpression) {
		state.braceStack.push('template');
		state.expectRegex = true;
	}
};

const scanSlash = (
	code: string,
	state: ScannerState,
	replaceRange: (start: number, end: number, replacement: string) => void,
) => {
	const nextChar = code[state.index + 1];
	if (nextChar === '/') {
		const end = scanLineCommentEnd(code, state.index);
		const original = code.slice(state.index, end);
		const updated = unpreserveLineComment(original);
		if (updated !== original) {
			replaceRange(state.index, end, updated);
		}
		state.index = end;
		return;
	}

	if (nextChar === '*') {
		const end = scanBlockCommentEnd(code, state.index);
		const original = code.slice(state.index, end);
		const updated = unpreserveBlockComment(original);
		if (updated !== original) {
			replaceRange(state.index, end, updated);
		}
		state.index = end;
		return;
	}

	if (state.expectRegex) {
		setValueState(state, scanRegex(code, state.index));
		return;
	}

	state.index += nextChar === '=' ? 2 : 1;
	state.expectRegex = true;
	state.afterDot = false;
	state.lastKeyword = '';
	state.lastWasBlockHeader = false;
};

const scanIdentifier = (code: string, state: ScannerState) => {
	const start = state.index;
	let index = start + 1;
	while (index < code.length && isIdentifierPart(code[index])) {
		index += 1;
	}
	const word = code.slice(start, index);
	state.index = index;
	if (state.afterDot) {
		state.expectRegex = false;
		state.lastKeyword = '';
		state.lastWasBlockHeader = false;
	} else {
		state.expectRegex = regexPrefixKeywords.has(word);
		state.lastKeyword = word;
		state.lastWasBlockHeader = blockHeaderKeywords.has(word);
	}
	state.afterDot = false;
};

const scanCloseBrace = (code: string, state: ScannerState) => {
	const braceKind = state.braceStack.pop();
	state.index += 1;
	if (braceKind === 'template') {
		advanceTemplate(code, state, state.index);
		return;
	}
	state.expectRegex = braceKind !== 'expr';
	state.afterDot = false;
	state.lastKeyword = '';
	state.lastWasBlockHeader = braceKind !== 'expr';
};

const scanDot = (code: string, state: ScannerState) => {
	const isSpread = code[state.index + 1] === '.' && code[state.index + 2] === '.';
	state.index += isSpread ? 3 : 1;
	state.expectRegex = isSpread;
	state.afterDot = !isSpread;
	state.lastKeyword = '';
	state.lastWasBlockHeader = false;
};

const scanOpenParen = (_code: string, state: ScannerState) => {
	state.parenRegexStack.push(statementParenKeywords.has(state.lastKeyword));
	state.index += 1;
	state.expectRegex = true;
	state.afterDot = false;
	state.lastKeyword = '';
	state.lastWasBlockHeader = false;
};

const scanCloseParen = (_code: string, state: ScannerState) => {
	const regexAfterParen = state.parenRegexStack.pop() ?? false;
	state.index += 1;
	state.expectRegex = regexAfterParen;
	state.afterDot = false;
	state.lastKeyword = '';
	state.lastWasBlockHeader = regexAfterParen;
};

const scanOpenBrace = (_code: string, state: ScannerState) => {
	state.braceStack.push(!state.expectRegex || state.lastWasBlockHeader ? 'block' : 'expr');
	state.index += 1;
	state.expectRegex = true;
	state.afterDot = false;
	state.lastKeyword = '';
	state.lastWasBlockHeader = true;
};

const scanCloseBracket = (_code: string, state: ScannerState) => {
	setValueState(state, state.index + 1);
};

const punctuatorHandlers: Record<string, (code: string, state: ScannerState) => void> = {
	'(': scanOpenParen,
	')': scanCloseParen,
	'{': scanOpenBrace,
	'}': scanCloseBrace,
	']': scanCloseBracket,
	'.': scanDot,
};

const scanPunctuator = (code: string, state: ScannerState) => {
	const char = code[state.index];
	const handler = punctuatorHandlers[char];
	if (handler) {
		handler(code, state);
		return;
	}

	const nextChar = code[state.index + 1];
	if (char === '=' && nextChar === '>') {
		state.index += 2;
		state.expectRegex = true;
		state.afterDot = false;
		state.lastKeyword = '';
		state.lastWasBlockHeader = true;
		return;
	}

	if ((char === '+' || char === '-') && nextChar === char) {
		state.index += 2;
		// Postfix ++/-- preserves non-regex state; prefix ++/-- preserves regex state.
		state.afterDot = false;
		state.lastKeyword = '';
		state.lastWasBlockHeader = false;
		return;
	}

	state.index += 1;
	state.expectRegex = true;
	state.afterDot = false;
	state.lastKeyword = '';
	state.lastWasBlockHeader = char === ';';
};

const scanToken = (
	code: string,
	state: ScannerState,
	replaceRange: (start: number, end: number, replacement: string) => void,
) => {
	const char = code[state.index];

	if (isWhitespace(char)) {
		state.index += 1;
		return;
	}

	switch (char) {
		case '/': {
			scanSlash(code, state, replaceRange);
			return;
		}
		case '\'':
		case '"': {
			setValueState(state, scanString(code, state.index, char));
			return;
		}
		case '`': {
			advanceTemplate(code, state, state.index + 1);
			return;
		}
		default: {
			if (isDigit(char) || (char === '.' && isDigit(code[state.index + 1]))) {
				setValueState(state, scanNumber(code, state.index));
				return;
			}
			if (isIdentifierStart(char)) {
				scanIdentifier(code, state);
				return;
			}
			scanPunctuator(code, state);
		}
	}
};

export const unpreserveComments = (
	code: string,
) => {
	const state: ScannerState = {
		index: code.startsWith('#!') ? scanLineCommentEnd(code, 0) : 0,
		expectRegex: true,
		afterDot: false,
		lastKeyword: '',
		lastWasBlockHeader: true,
		parenRegexStack: [],
		braceStack: [],
	};

	let lastFlushed = 0;
	let chunks: string[] | undefined;

	const replaceRange = (start: number, end: number, replacement: string) => {
		chunks ??= [];
		chunks.push(code.slice(lastFlushed, start), replacement);
		lastFlushed = end;
	};

	while (state.index < code.length) {
		scanToken(code, state, replaceRange);
	}

	if (!chunks) {
		return code;
	}

	chunks.push(code.slice(lastFlushed));
	return chunks.join('');
};

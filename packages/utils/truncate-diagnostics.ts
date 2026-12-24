import { isUtf8 } from 'node:buffer';

const maxDiagnosticBytes = 4096;

export const truncateDiagnostics = (text: string) => {
	const totalBytes = Buffer.byteLength(text);
	if (totalBytes <= maxDiagnosticBytes) {
		return text;
	}

	// Leave space for the omission notice and keep both excerpts on UTF-8 boundaries.
	const excerptBytes = (maxDiagnosticBytes - 64) / 2;
	let head = Buffer.from(text.slice(0, excerptBytes)).subarray(0, excerptBytes);
	let tail = Buffer.from(text.slice(-excerptBytes)).subarray(-excerptBytes);
	while (!isUtf8(head)) {
		head = head.subarray(0, -1);
	}
	while (!isUtf8(tail)) {
		tail = tail.subarray(1);
	}

	const omitted = totalBytes - head.length - tail.length;
	return `${head}\n... ${omitted} bytes omitted ...\n${tail}`;
};

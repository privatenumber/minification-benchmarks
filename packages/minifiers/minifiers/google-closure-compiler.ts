import { isUtf8 } from 'node:buffer';
import Compiler from 'google-closure-compiler';
import { getNativeImagePath } from 'google-closure-compiler/lib/utils.js';
import { createMinifier } from '../utils/create-minifier.ts';

const nativeImagePath = getNativeImagePath();
const maxDiagnosticBytes = 4096;

const truncateDiagnostics = (text: string) => {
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

export default createMinifier(
	'google-closure-compiler',
	{
		default: async ({ filePath }) => {
			const compiler = new Compiler({
				js: filePath,

				// Closure Library / deps handling off
				dependency_mode: 'NONE',

				// Ignore @export-related passes
				generate_exports: false,
				export_local_property_definitions: false,

				// Keep it to pure minification
				rewrite_polyfills: false,
				apply_input_source_maps: false,
				parse_inline_source_maps: false,
				language_in: 'ECMASCRIPT_NEXT',
				language_out: 'ECMASCRIPT_NEXT',
				charset: 'utf8',
				emit_use_strict: false,
				compilation_level: 'SIMPLE',
			});

			// Prefer the bundled GraalVM native binary when available on this platform,
			// falling back to the JVM JAR only when no native binary is installed.
			if (nativeImagePath) {
				compiler.JAR_PATH = null;
				compiler.javaPath = nativeImagePath;
			}

			return await new Promise<string>((resolve, reject) => {
				compiler.run((exitCode, stdOut, stdError) => {
					if (exitCode !== 0) {
						const message = stdError || `google-closure-compiler exited with code ${exitCode}`;
						reject(new Error(truncateDiagnostics(message)));
						return;
					}
					resolve(stdOut);
				});
			});
		},
	},
);

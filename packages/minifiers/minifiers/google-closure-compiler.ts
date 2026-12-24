import Compiler from 'google-closure-compiler';
import { getNativeImagePath } from 'google-closure-compiler/lib/utils.js';
import { truncateDiagnostics } from '@minification-benchmarks/utils/truncate-diagnostics.ts';
import { createMinifier } from '../utils/create-minifier.ts';

const nativeImagePath = getNativeImagePath();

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
	{ executionModel: 'subprocess' },
);

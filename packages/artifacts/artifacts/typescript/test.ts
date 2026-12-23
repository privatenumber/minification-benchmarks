import assert from 'node:assert/strict';
import type typescript from 'typescript';
import { defineTest } from '../../utils/define-test.ts';

const minimalLibrary = `
interface String { length: number; }
interface Number {}
interface Boolean {}
interface Object {}
interface Function {}
interface CallableFunction {}
interface NewableFunction {}
interface Array<T> { length: number; }
interface IArguments {}
interface RegExp {}
`;

const createMemoryHost = (
	ts: typeof typescript,
	files: Map<string, string>,
): typescript.CompilerHost => ({
	getSourceFile: (fileName, languageVersion) => {
		const content = files.get(fileName);
		return content === undefined
			? undefined
			: ts.createSourceFile(fileName, content, languageVersion);
	},
	writeFile: () => {},
	getDefaultLibFileName: () => 'lib.d.ts',
	useCaseSensitiveFileNames: () => true,
	getCanonicalFileName: fileName => fileName,
	getCurrentDirectory: () => '',
	getNewLine: () => '\n',
	fileExists: fileName => files.has(fileName),
	readFile: fileName => files.get(fileName),
	directoryExists: () => true,
	getDirectories: () => [],
});

export default defineTest<typeof typescript>({
	run: (ts) => {
		const es3Result = ts.transpileModule('let x: () => string = () => "string"', {
			compilerOptions: {
				target: ts.ScriptTarget.ES3,
				newLine: ts.NewLineKind.LineFeed,
			},
		});
		assert.strictEqual(es3Result.outputText, 'var x = function () { return "string"; };\n');

		const jsxClassSource = `
			interface Props { label: string; }
			export class Greeter {
				async format(value: string): Promise<string> {
					return value.toUpperCase();
				}
			}
			export const View = ({ label }: Props) => <span className="tag">{label}</span>;
		`;
		const transpiled = ts.transpileModule(jsxClassSource, {
			compilerOptions: {
				target: ts.ScriptTarget.ES2017,
				module: ts.ModuleKind.ESNext,
				jsx: ts.JsxEmit.React,
				newLine: ts.NewLineKind.LineFeed,
			},
		});
		assert.ok(transpiled.outputText.includes('class Greeter'));
		assert.ok(transpiled.outputText.includes('async format(value)'));
		assert.ok(transpiled.outputText.includes('React.createElement("span", { className: "tag" }, label)'));
		assert.ok(!transpiled.outputText.includes('interface Props'));

		const parsed = ts.createSourceFile(
			'ast.ts',
			'interface Item { id: number }\nclass Store {}\nfunction compute(x: number) { return x * 2; }',
			ts.ScriptTarget.ES2020,
			true,
		);
		const declarations: string[] = [];
		const visit = (node: typescript.Node) => {
			const isNamedDeclaration = (
				ts.isInterfaceDeclaration(node)
				|| ts.isClassDeclaration(node)
				|| ts.isFunctionDeclaration(node)
			);
			if (isNamedDeclaration && node.name) {
				declarations.push(node.name.text);
			}
			ts.forEachChild(node, visit);
		};
		visit(parsed);
		assert.deepStrictEqual(declarations, ['Item', 'Store', 'compute']);

		const files = new Map<string, string>([
			['lib.d.ts', minimalLibrary],
			['valid.ts', 'export const sum = (a: number, b: number): number => a + b;\n'],
			['invalid.ts', 'export const count: number = "oops";\n'],
		]);
		const host = createMemoryHost(ts, files);
		const compilerOptions: typescript.CompilerOptions = {
			target: ts.ScriptTarget.ES2020,
			module: ts.ModuleKind.ESNext,
			strict: true,
		};

		const validProgram = ts.createProgram(['valid.ts'], compilerOptions, host);
		assert.deepStrictEqual(ts.getPreEmitDiagnostics(validProgram), []);

		const invalidProgram = ts.createProgram(['invalid.ts'], compilerOptions, host);
		const diagnostics = ts.getPreEmitDiagnostics(invalidProgram);
		assert.deepStrictEqual(diagnostics.map(diagnostic => diagnostic.code), [2322]);
		assert.match(
			ts.flattenDiagnosticMessageText(diagnostics[0].messageText, '\n'),
			/Type 'string' is not assignable to type 'number'/,
		);
	},
});

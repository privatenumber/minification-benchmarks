import { AssertionError } from 'node:assert';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import vm from 'node:vm';
import { getNativeImagePath } from 'google-closure-compiler/lib/utils.js';
import { importString } from '@minification-benchmarks/artifacts/utils/import-string.ts';
import { getMinifier } from '../utils/get-minifier.ts';
import { minifiersDirectory } from '../utils/minifiers-directory.ts';
import type { MinifierFunction, MinifierLoaded, ModuleFormat } from '../utils/create-minifier.ts';
import { semanticsCases } from './cases.ts';
import type {
	CaseResult,
	MinifierSemanticsReport,
	SemanticsCase,
} from './types.ts';

const evaluateCjs = (code: string): unknown => {
	const moduleObject: { exports: unknown } = { exports: {} };
	const factory = vm.runInThisContext(`(function(exports, module) {\n${code}\n})`) as (
		exports: unknown,
		module: { exports: unknown },
	) => void;
	factory(moduleObject.exports, moduleObject);
	return moduleObject.exports;
};

export const evaluateCaseCode = async (
	code: string,
	format: ModuleFormat,
) => (
	format === 'esm'
		? importString(code)
		: evaluateCjs(code)
);

const formatValue = (value: unknown) => {
	try {
		return JSON.stringify(
			value,
			(_key, item) => (typeof item === 'bigint' ? `${item}n` : item),
		);
	} catch {
		return String(value);
	}
};

const summarizeError = (error: unknown) => {
	if (error instanceof AssertionError && 'actual' in error && 'expected' in error) {
		return `expected ${formatValue(error.expected)}, got ${formatValue(error.actual)}`.slice(0, 260);
	}
	const message = error instanceof Error ? error.message : String(error);
	const firstLine = message
		.split(/\r?\n/)
		.map(line => line.trim())
		.find(Boolean);
	return (firstLine ?? 'Unknown error').slice(0, 260);
};

const execFileAsync = promisify(execFile);

const hasExecutable = async (command: string, args: string[]) => {
	try {
		await execFileAsync(command, args);
		return true;
	} catch {
		return false;
	}
};

const checkPlatformAvailability = async (
	minifierPath: string,
): Promise<string | undefined> => {
	const baseName = minifierPath.replace(/\.ts$/, '');
	if (baseName === 'cminify' && (process.platform !== 'linux' || process.arch !== 'x64')) {
		return 'Linux x64 only';
	}
	if (
		baseName === 'google-closure-compiler'
		&& !getNativeImagePath()
		&& !(await hasExecutable('java', ['-version']))
	) {
		return 'Requires the native compiler or Java runtime';
	}
	if (baseName === 'jshrink' && !(await hasExecutable('php', ['-v']))) {
		return 'Requires PHP and Composer';
	}
	return undefined;
};

export const verifyBaselineCases = async (
	cases: SemanticsCase[] = semanticsCases,
) => {
	for (const semanticsCase of cases) {
		const exported = await evaluateCaseCode(semanticsCase.code, semanticsCase.format);
		await semanticsCase.verify(exported);
	}
};

export const runCaseForMinifier = async (
	minifierFunction: MinifierFunction,
	semanticsCase: SemanticsCase,
	caseFilePath: string,
): Promise<CaseResult> => {
	let minifiedCode: string;
	try {
		minifiedCode = await minifierFunction({
			code: semanticsCase.code,
			filePath: caseFilePath,
			format: semanticsCase.format,
		});
		if (minifiedCode.trim() === '') {
			throw new Error('Empty output');
		}
	} catch (error) {
		return {
			caseId: semanticsCase.id,
			status: 'parse-error',
			error: summarizeError(error),
		};
	}

	try {
		const exported = await evaluateCaseCode(minifiedCode, semanticsCase.format);
		await semanticsCase.verify(exported);
		return {
			caseId: semanticsCase.id,
			status: 'pass',
		};
	} catch (error) {
		return {
			caseId: semanticsCase.id,
			status: 'fail',
			error: summarizeError(error),
		};
	}
};

const loadAvailableMinifiers = async (
	filter?: string[],
) => {
	const directoryEntries = await fs.readdir(minifiersDirectory);
	const entries = directoryEntries
		.filter(filePath => !filePath.startsWith('_'))
		.toSorted();

	const selected = filter && filter.length > 0
		? entries.filter((entry) => {
			const normalized = entry.replace(/\.ts$/, '');
			return filter.includes(entry) || filter.includes(normalized);
		})
		: entries;

	const loaded: Array<{
		minifierPath: string;
		minifier?: MinifierLoaded;
		skippedReason?: string;
	}> = [];

	for (const minifierPath of selected) {
		const platformSkip = await checkPlatformAvailability(minifierPath);
		if (platformSkip) {
			loaded.push({
				minifierPath,
				skippedReason: platformSkip,
			});
			continue;
		}
		try {
			const minifier = await getMinifier(minifierPath);
			loaded.push({
				minifierPath,
				minifier,
			});
		} catch (error) {
			loaded.push({
				minifierPath,
				skippedReason: summarizeError(error),
			});
		}
	}

	return loaded;
};

const runMinifierInstances = async (
	minifier: MinifierLoaded,
	caseFiles: Map<string, string>,
	cases: SemanticsCase[],
): Promise<MinifierSemanticsReport[]> => {
	const reports: MinifierSemanticsReport[] = [];

	for (const [instanceName, minifierFunction] of Object.entries(minifier.instances)) {
		const results: CaseResult[] = [];
		for (const semanticsCase of cases) {
			const result = await runCaseForMinifier(
				minifierFunction,
				semanticsCase,
				caseFiles.get(semanticsCase.id)!,
			);
			results.push(result);
		}

		const passed = results.filter(result => result.status === 'pass').length;
		const displayName = instanceName === 'default'
			? minifier.name
			: `${minifier.name} (${instanceName})`;

		reports.push({
			minifierName: minifier.name,
			displayName,
			minifierPath: minifier.minifierPath!,
			instanceName,
			version: minifier.meta.version,
			passed,
			total: cases.length,
			results,
		});
	}

	return reports;
};

export const runSemanticsMatrix = async (options: {
	cases?: SemanticsCase[];
	minifiers?: string[];
} = {}): Promise<MinifierSemanticsReport[]> => {
	const cases = options.cases ?? semanticsCases;
	await verifyBaselineCases(cases);

	const loadedMinifiers = await loadAvailableMinifiers(options.minifiers);
	const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'semantics-cases-'));
	const caseFiles = new Map<string, string>();

	try {
		for (const semanticsCase of cases) {
			const extension = semanticsCase.format === 'esm' ? '.mjs' : '.js';
			const caseFilePath = path.join(temporaryDirectory, `${semanticsCase.id}${extension}`);
			await fs.writeFile(caseFilePath, semanticsCase.code, 'utf8');
			caseFiles.set(semanticsCase.id, caseFilePath);
		}

		const reports: MinifierSemanticsReport[] = [];
		for (const entry of loadedMinifiers) {
			if (!entry.minifier) {
				const fallbackName = entry.minifierPath.replace(/\.ts$/, '');
				reports.push({
					minifierName: fallbackName,
					displayName: fallbackName,
					minifierPath: entry.minifierPath,
					instanceName: 'default',
					skippedReason: entry.skippedReason ?? 'Unavailable',
					passed: 0,
					total: cases.length,
					results: [],
				});
				continue;
			}

			await entry.minifier.setup?.();
			try {
				const instanceReports = await runMinifierInstances(entry.minifier, caseFiles, cases);
				reports.push(...instanceReports);
			} finally {
				await entry.minifier.teardown?.();
			}
		}

		return reports;
	} finally {
		await fs.rm(temporaryDirectory, {
			recursive: true,
			force: true,
		});
	}
};

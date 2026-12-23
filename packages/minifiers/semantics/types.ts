import type { ModuleFormat } from '../utils/create-minifier.ts';

export type SemanticsCategory = 'core-safety' | 'modern-syntax' | 'strict-spec';

export type SemanticsCase = {
	id: string;
	title: string;
	category: SemanticsCategory;
	description: string;
	format: ModuleFormat;
	code: string;
	verify: (exported: unknown) => void | Promise<void>;
};

export type CaseStatus = 'pass' | 'fail' | 'parse-error';

export type CaseResult = {
	caseId: string;
	status: CaseStatus;
	error?: string;
};

export type MinifierSemanticsReport = {
	minifierName: string;
	displayName: string;
	minifierPath: string;
	instanceName: string;
	version?: string;
	skippedReason?: string;
	passed: number;
	total: number;
	results: CaseResult[];
};

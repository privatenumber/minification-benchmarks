import { loadPackageJson, getPackageJsonMeta } from './package-json.ts';
import { loadComposerInstalled, getMeta } from './composer.ts';

export type ModuleFormat = 'cjs' | 'esm';

export type MinifySubject = {
	code: string;
	filePath: string;
	format?: ModuleFormat;
};

export type MinifierFunction = (
	minifySubject: MinifySubject,
) => Promise<string> | string;

export type MinifierHooks = {
	setup?: () => Promise<void> | void;
	teardown?: () => Promise<void> | void;
};

type MinifierOptions = MinifierHooks & {
	executionModel?: 'in-process' | 'subprocess';
};

export type MinifiedResult = {
	code: string;
	time: number;
};

type Instances = Record<string, MinifierFunction>;

export type MetaData = {
	name: string;
	version: string;
	url: string;
	registry: 'npm' | 'composer';
};

export class Minifier {
	minifierPath?: string;

	name: string;

	instances: Instances;

	executionModel: 'in-process' | 'subprocess';

	setup?: () => Promise<void> | void;

	teardown?: () => Promise<void> | void;

	meta?: MetaData;

	configHash?: string;

	constructor(
		name: string,
		instances: Instances,
		options?: MinifierOptions,
	) {
		this.name = name;
		this.instances = instances;
		this.executionModel = options?.executionModel ?? 'in-process';
		this.setup = options?.setup;
		this.teardown = options?.teardown;
	}

	async loadMeta(
		minifierPath: string,
		configHash: string,
	) {
		this.minifierPath = minifierPath;
		this.configHash = configHash;

		const packageJson = await loadPackageJson(this.name);
		if (packageJson) {
			this.meta = getPackageJsonMeta(packageJson);
			return;
		}

		const composerInstalled = await loadComposerInstalled(this.name);
		if (composerInstalled) {
			this.meta = getMeta(composerInstalled);
			return;
		}
		throw new Error(`No package metadata found for minifier "${this.name}"`);
	}
}

export type MinifierLoaded = {
	meta: MetaData;
} & Minifier;

export const createMinifier = (
	minifierName: string,
	instances: Instances,
	options?: MinifierOptions,
) => new Minifier(minifierName, instances, options);

export const measureMinifier = async (
	minifier: Pick<Minifier, 'setup' | 'teardown'>,
	instance: MinifierFunction,
	minifySubject: MinifySubject,
): Promise<MinifiedResult> => {
	await minifier.setup?.();

	try {
		const startTime = process.hrtime();
		const code = await instance(minifySubject);
		const elapsed = process.hrtime(startTime);

		if (code === '') {
			throw new Error('Empty output');
		}

		return {
			code,
			time: (elapsed[0] * 1000) + (elapsed[1] / 1e6),
		};
	} finally {
		await minifier.teardown?.();
	}
};

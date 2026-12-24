import { loadPackageJson, getPackageJsonMeta } from './package-json.ts';
import { loadComposerInstalled, getMeta } from './composer.ts';

export type MinifySubject = {
	code: string;
	filePath: string;
};

export type MinifierFunction = (
	minifySubject: MinifySubject,
) => Promise<string> | string;

export type MinifierHooks = {
	setup?: () => Promise<void> | void;
	teardown?: () => Promise<void> | void;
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

	setup?: () => Promise<void> | void;

	teardown?: () => Promise<void> | void;

	meta?: MetaData;

	configHash?: string;

	constructor(
		name: string,
		instances: Instances,
		hooks?: MinifierHooks,
	) {
		this.name = name;
		this.instances = instances;
		this.setup = hooks?.setup;
		this.teardown = hooks?.teardown;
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
	hooks?: MinifierHooks,
) => new Minifier(minifierName, instances, hooks);

export const measureMinifier = async (
	minifier: Pick<Minifier, 'setup' | 'teardown'>,
	instance: MinifierFunction,
	minifySubject: MinifySubject,
): Promise<MinifiedResult> => {
	await minifier.setup?.();

	await using stack = new AsyncDisposableStack();
	if (minifier.teardown) {
		stack.defer(() => minifier.teardown!());
	}

	const startTime = performance.now();
	const code = await instance(minifySubject);
	const time = performance.now() - startTime;

	if (code === '') {
		throw new Error('Empty output');
	}

	return {
		code,
		time,
	};
};

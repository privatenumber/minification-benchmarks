import { fileURLToPath } from 'node:url';
import { findUp } from 'find-up';
import { readJsonFile } from '@minification-benchmarks/utils/read-json-file.ts';
import type { MetaData } from './create-minifier.ts';

type ComposerPackage = {
	name: string;
	version: string;
	source: {
		type: 'git';
		url: string;
	};
};

type ComposerInstalled = {
	packages: ComposerPackage[];
} | ComposerPackage[];

export const loadComposerInstalled = async (
	packageName: string,
) => {
	const composerInstalledPath = await findUp(
		'vendor/composer/installed.json',
		{
			cwd: fileURLToPath(new URL('..', import.meta.url)),
		},
	);

	if (!composerInstalledPath) {
		throw new Error('Run `composer install` in packages/minifiers');
	}

	let composerInstalled = await readJsonFile(composerInstalledPath) as ComposerInstalled;
	if ('packages' in composerInstalled) {
		composerInstalled = composerInstalled.packages;
	}

	return composerInstalled.find(({ name }) => name === packageName);
};

export const getMeta = (
	{
		name,
		version,
		source,
	}: ComposerPackage,
): MetaData => {
	if (!source) {
		throw new Error(`No source found for ${name}`);
	}

	if (version.startsWith('v')) {
		version = version.slice(1);
	}

	let repository = source.url;

	if (source.type === 'git') {
		const gitHub = repository.match(/^(?:git\+)?(https.+)\.git$/);
		if (gitHub) {
			repository = gitHub[1];
		}
	}

	return {
		name,
		version,
		url: repository,
		registry: 'composer',
	};
};

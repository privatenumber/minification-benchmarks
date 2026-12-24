import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { readPackageUp, type NormalizedPackageJson } from 'read-pkg-up';
import { getSize, getGzipSize } from '@minification-benchmarks/utils/get-size.ts';
import { unpreserveComments } from './unpreserve-comments.ts';
import type { Test } from './define-test.ts';
import { createDomContainer } from './dom.ts';
import { requireString } from './require-string.ts';
import { blockConsole } from './block-console.ts';

type ArtifactMeta = {
	package: string;
	filePath: string;
};

const readPublicPackageUp = async (cwd: string) => {
	let packageFound = await readPackageUp({ cwd });
	while (packageFound!.packageJson.private || !packageFound!.packageJson.name) {
		packageFound = await readPackageUp({
			cwd: path.join(path.dirname(packageFound!.path), '..'),
		});
	}
	return packageFound!.packageJson;
};

const nodeModulesPath = path.join(import.meta.dirname, '../node_modules');
const unpreserveCommentsPath = path.join(import.meta.dirname, 'unpreserve-comments.ts');

let unpreserveCommentsVersionHashPromise: Promise<string> | undefined;
const getUnpreserveCommentsVersionHash = () => {
	unpreserveCommentsVersionHashPromise ??= fs.readFile(unpreserveCommentsPath).then(
		source => crypto.hash('sha256', source),
	);
	return unpreserveCommentsVersionHashPromise;
};

export class Artifact {
	meta: ArtifactMeta;

	filePath: string;

	fullFilePath: string;

	code?: string;

	size?: number;

	gzipSize?: number;

	packageJson?: NormalizedPackageJson;

	// Set by loadArtifact
	name?: string;

	loadTest?: () => Promise<Test>;

	#sourceFilePath?: string;

	#sidecarFilePath?: string;

	constructor(
		meta: ArtifactMeta,
	) {
		this.meta = meta;
		this.filePath = meta.filePath;
		this.fullFilePath = path.join(nodeModulesPath, meta.package, this.filePath);
	}

	async load() {
		await Promise.all([
			this.loadCode(),
			this.loadMeta(),
		]);
	}

	async loadCode() {
		if (this.fullFilePath !== this.#sidecarFilePath) {
			this.#sourceFilePath = this.fullFilePath;
		}
		const sourceFilePath = this.#sourceFilePath!;

		const [originalCode, versionHash] = await Promise.all([
			fs.readFile(sourceFilePath, 'utf8'),
			getUnpreserveCommentsVersionHash(),
		]);

		const contentHash = crypto.hash('sha256', `${versionHash}\0${originalCode}`).slice(0, 12);

		// For minifiers like Google Closure that read from path
		const extension = path.extname(sourceFilePath); // e.g. ".js"
		const base = extension ? sourceFilePath.slice(0, -extension.length) : sourceFilePath;
		const strippedFilePath = `${base}.no-comments.${contentHash}${extension}`;

		let code: string;
		try {
			code = await fs.readFile(strippedFilePath, 'utf8');
			this.#sidecarFilePath = strippedFilePath;
			this.fullFilePath = strippedFilePath;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
				throw error;
			}

			code = unpreserveComments(originalCode);
			if (originalCode === code) {
				this.#sidecarFilePath = undefined;
				this.fullFilePath = sourceFilePath;
			} else {
				const temporaryPath = `${strippedFilePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
				await using cleanup = new AsyncDisposableStack();
				cleanup.defer(() => fs.rm(temporaryPath, { force: true }));
				await fs.writeFile(temporaryPath, code);
				await fs.rename(temporaryPath, strippedFilePath);
				this.#sidecarFilePath = strippedFilePath;
				this.fullFilePath = strippedFilePath;
			}
		}

		this.code = code;
		this.size = getSize(code);
		this.gzipSize = getGzipSize(code);
	}

	async loadMeta() {
		const directory = path.dirname(this.#sourceFilePath ?? this.fullFilePath);
		const packageJson = await readPublicPackageUp(directory);
		assert.ok(this.meta.package === packageJson.name, `Mismatching package name: ${this.meta.package} !== ${packageJson.name}`);
		this.packageJson = packageJson;
	}

	async validate(
		code?: string,
	) {
		if (code === undefined) {
			code = this.code;
		}

		if (code === undefined) {
			throw new Error('No code');
		}

		assert.ok(this.loadTest, `No test for ${this.meta.package}`);
		const test = await this.loadTest();

		using _console = blockConsole();
		if ('runWithDom' in test) {
			// Bundles such as jQuery and Vue detect the browser while loading.
			using dom = createDomContainer();
			await test.runWithDom(requireString(code), dom.container);
		} else {
			await test.run(requireString(code));
		}
	}
}

export type ArtifactLoaded = {
	name: string;

	code: string;

	size: number;

	gzipSize: number;

	packageJson: NormalizedPackageJson;
} & Artifact;

export const defineArtifact = (
	artifactMeta: ArtifactMeta,
) => new Artifact(artifactMeta);

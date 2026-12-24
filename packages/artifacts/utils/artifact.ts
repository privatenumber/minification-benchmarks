import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { readPackageUp, type NormalizedPackageJson } from 'read-pkg-up';
import { getSize, getGzipSize } from '@minification-benchmarks/utils/get-size.ts';
import { unpreserveComments } from './unpreserve-comments.ts';
import type { Test } from './define-test.ts';
import { withDomContainer } from './dom.ts';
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

const nodeModulesPath = fileURLToPath(new URL('../node_modules', import.meta.url));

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
		// For minifiers like Google Closure that read from path
		const extension = path.extname(this.fullFilePath); // e.g. ".js"
		const base = this.fullFilePath.slice(0, -extension.length);
		const strippedFilePath = `${base}.no-comments${extension}`;

		let code;
		try {
			code = await fs.readFile(strippedFilePath, 'utf8');
			this.fullFilePath = strippedFilePath;
		} catch {
			const originalCode = await fs.readFile(this.fullFilePath, 'utf8');
			code = unpreserveComments(originalCode);
			if (originalCode !== code) {
				await fs.writeFile(strippedFilePath, code);
				this.fullFilePath = strippedFilePath;
			}
		}

		this.code = code;
		this.size = getSize(code);
		this.gzipSize = getGzipSize(code);
	}

	async loadMeta() {
		const packageJson = await readPublicPackageUp(this.fullFilePath);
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

		const privateConsole = blockConsole();
		try {
			if ('runWithDom' in test) {
				// Bundles such as jQuery and Vue detect the browser while loading.
				await withDomContainer(container => test.runWithDom(requireString(code), container));
			} else {
				await test.run(requireString(code));
			}
		} finally {
			privateConsole.restore();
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

import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readPackageUp, type NormalizedPackageJson } from 'read-pkg-up';
import {
	getSize,
	getGzipSize,
	getBrotliSize,
	getZstdSize,
} from '@minification-benchmarks/utils/get-size.ts';
import { unpreserveComments } from './unpreserve-comments.ts';
import type { Test } from './define-test.ts';
import { withDomContainer } from './dom.ts';
import { requireString } from './require-string.ts';
import { importString } from './import-string.ts';
import { blockConsole } from './block-console.ts';

export type ArtifactFormat = 'cjs' | 'esm';

type ArtifactMeta = {
	package: string;
	packageDirectory?: string;
	filePath: string;
	format?: ArtifactFormat;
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
const unpreserveCommentsUrl = new URL('unpreserve-comments.ts', import.meta.url);

let unpreserveCommentsVersionHashPromise: Promise<string> | undefined;
const getUnpreserveCommentsVersionHash = () => {
	unpreserveCommentsVersionHashPromise ??= fs.readFile(unpreserveCommentsUrl).then(
		source => crypto.createHash('sha256').update(source).digest('hex'),
	);
	return unpreserveCommentsVersionHashPromise;
};

export class Artifact {
	meta: ArtifactMeta;

	format: ArtifactFormat;

	filePath: string;

	fullFilePath: string;

	code?: string;

	size?: number;

	packageJson?: NormalizedPackageJson;

	// Set by loadArtifact
	name?: string;

	testFileHash?: string;

	loadTest?: () => Promise<Test>;

	#sourceFilePath?: string;

	#sidecarFilePath?: string;

	#gzipSize?: number;

	#brotliSize?: number;

	#zstdSize?: number;

	#contentHash?: string;

	constructor(
		meta: ArtifactMeta,
	) {
		this.meta = meta;
		this.format = meta.format ?? 'cjs';
		this.filePath = meta.filePath;
		this.fullFilePath = path.join(
			nodeModulesPath,
			meta.packageDirectory ?? meta.package,
			this.filePath,
		);
	}

	// Compressed sizes and content hash are computed lazily so benchmark child
	// processes do not spend CPU compressing the unminified original artifact.
	get gzipSize(): number {
		if (this.#gzipSize === undefined) {
			assert.ok(this.code !== undefined, 'Artifact code is not loaded');
			this.#gzipSize = getGzipSize(this.code);
		}
		return this.#gzipSize;
	}

	get brotliSize(): number {
		if (this.#brotliSize === undefined) {
			assert.ok(this.code !== undefined, 'Artifact code is not loaded');
			this.#brotliSize = getBrotliSize(this.code);
		}
		return this.#brotliSize;
	}

	get zstdSize(): number {
		if (this.#zstdSize === undefined) {
			assert.ok(this.code !== undefined, 'Artifact code is not loaded');
			this.#zstdSize = getZstdSize(this.code);
		}
		return this.#zstdSize;
	}

	get contentHash(): string {
		if (this.#contentHash === undefined) {
			assert.ok(this.code !== undefined, 'Artifact code is not loaded');
			this.#contentHash = crypto.createHash('sha256')
				.update(this.code, 'utf8')
				.digest('hex')
				.slice(0, 10);
		}
		return this.#contentHash;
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

		const contentHash = crypto
			.createHash('sha256')
			.update(versionHash)
			.update('\0')
			.update(originalCode)
			.digest('hex')
			.slice(0, 12);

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
				try {
					await fs.writeFile(temporaryPath, code);
					await fs.rename(temporaryPath, strippedFilePath);
				} finally {
					await fs.rm(temporaryPath, { force: true });
				}
				this.#sidecarFilePath = strippedFilePath;
				this.fullFilePath = strippedFilePath;
			}
		}

		this.code = code;
		this.size = getSize(code);
		this.#gzipSize = undefined;
		this.#brotliSize = undefined;
		this.#zstdSize = undefined;
		this.#contentHash = undefined;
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
		const evaluate = () => (this.format === 'esm' ? importString(code) : requireString(code));

		const privateConsole = blockConsole();
		try {
			if ('runWithDom' in test) {
				// Bundles such as jQuery and Vue detect the browser while loading.
				await withDomContainer(async container => test.runWithDom(await evaluate(), container));
			} else {
				await test.run(await evaluate());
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

	brotliSize: number;

	zstdSize: number;

	contentHash: string;

	testFileHash: string;

	packageJson: NormalizedPackageJson;
} & Artifact;

export const defineArtifact = (
	artifactMeta: ArtifactMeta,
) => new Artifact(artifactMeta);

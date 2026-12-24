import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const importString = async <T = Record<string, unknown>>(
	code: string,
): Promise<T> => {
	const temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'minification-benchmarks-esm-'));
	const modulePath = path.join(temporaryDirectory, 'index.mjs');
	try {
		await fs.writeFile(modulePath, code, 'utf8');
		return await import(pathToFileURL(modulePath).href) as T;
	} finally {
		await fs.rm(temporaryDirectory, {
			recursive: true,
			force: true,
		});
	}
};

import fs from 'node:fs/promises';
import { expect, test } from 'manten';
import { createFixture } from 'fs-fixture';
import { Artifact } from '../../utils/artifact.ts';

test('invalidates sidecar cache when source content changes', async () => {
	await using fixture = await createFixture({
		'fixture.js': '//! v1 banner\nmodule.exports = 1;\n',
	});
	const sourceFilePath = fixture.getPath('fixture.js');

	const artifact = new Artifact({
		package: 'fixture',
		filePath: 'fixture.js',
	});
	artifact.fullFilePath = sourceFilePath;

	await artifact.loadCode();
	const firstSidecarPath = artifact.fullFilePath;
	expect(firstSidecarPath).not.toBe(sourceFilePath);
	expect(firstSidecarPath).toMatch(/fixture\.no-comments\.[0-9a-f]{12}\.js$/);
	expect(artifact.code).toBe('// v1 banner\nmodule.exports = 1;\n');
	expect(await fs.readFile(firstSidecarPath, 'utf8')).toBe(artifact.code);

	// Mutate original source file and reload on the same Artifact instance
	await fixture.writeFile('fixture.js', '/*! v2 banner */\nmodule.exports = 2;\n');
	await artifact.loadCode();
	const secondSidecarPath = artifact.fullFilePath;
	expect(secondSidecarPath).not.toBe(firstSidecarPath);
	expect(secondSidecarPath).toMatch(/fixture\.no-comments\.[0-9a-f]{12}\.js$/);
	expect(artifact.code).toBe('/* v2 banner */\nmodule.exports = 2;\n');
	expect(await fs.readFile(secondSidecarPath, 'utf8')).toBe(artifact.code);

	// Removing preserved comments reverts fullFilePath back to source file
	await fixture.writeFile('fixture.js', 'module.exports = 3;\n');
	await artifact.loadCode();
	expect(artifact.fullFilePath).toBe(sourceFilePath);
	expect(artifact.code).toBe('module.exports = 3;\n');
});

test('writes sidecars atomically across concurrent loads and does not race loadMeta', async () => {
	const sourceCode = `//! legal header\n${'/*! block */\n'.repeat(200)}module.exports = 42;\n`;
	await using fixture = await createFixture({
		'package.json': JSON.stringify({
			name: 'atomic-fixture',
			version: '1.0.0',
		}),
		'index.js': sourceCode,
	});
	const sourceFilePath = fixture.getPath('index.js');

	const artifacts = Array.from({ length: 8 }, () => {
		const artifact = new Artifact({
			package: 'atomic-fixture',
			filePath: 'index.js',
		});
		artifact.fullFilePath = sourceFilePath;
		return artifact;
	});

	await Promise.all(artifacts.map(artifact => artifact.load()));

	const expectedCode = `// legal header\n${'/* block */\n'.repeat(200)}module.exports = 42;\n`;
	const sidecarPaths = new Set(artifacts.map(artifact => artifact.fullFilePath));
	expect(sidecarPaths.size).toBe(1);

	for (const artifact of artifacts) {
		expect(artifact.code).toBe(expectedCode);
		expect(artifact.packageJson?.name).toBe('atomic-fixture');
	}

	const entries = await fixture.readdir();
	expect(entries.filter(entry => entry.endsWith('.tmp'))).toStrictEqual([]);
});

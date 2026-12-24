import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test } from 'manten';
import { createFixture } from 'fs-fixture';
import { createMinifier, getMinifier, measureMinifier } from '../../index.ts';
import { runMinifier } from '../../utils/run-minifier.ts';

test('accepts stderr on success', async () => {
	const output = await runMinifier(process.execPath, ['-e', 'process.stderr.write("warning"); process.stdout.write("ok")']);
	expect(output).toBe('ok');
});

test('preserves trailing newline from stdout', async () => {
	const output = await runMinifier(process.execPath, ['-e', String.raw`process.stdout.write("ok\n")`]);
	expect(output).toBe('ok\n');
});

test('reports nonzero exits with stderr', async () => {
	const error = await runMinifier(process.execPath, ['-e', 'process.stdin.pipe(process.stderr); process.stdin.on("end", () => process.exit(1))'], {
		input: '  1 | <?php\nerror: Unexpected token\n',
	}).catch(error_ => error_ as Error);
	expect(error).toBeInstanceOf(Error);
	expect((error as Error).message).toMatch(/^ {2}1 \| <\?php\nerror: Unexpected token\nCommand failed with exit code 1:/);
});

test('rejects nonzero exits without stderr', async () => {
	await expect(runMinifier(process.execPath, ['-e', 'process.exit(7)'])).rejects.toThrow('exit code 7');
});

test('reports spawn errors', async () => {
	await expect(runMinifier('/nonexistent/minifier', [])).rejects.toThrow('ENOENT');
});

test('runs setup and teardown hooks outside the minification timer', async () => {
	const events: string[] = [];
	const minifier = createMinifier(
		'delayed-minifier',
		{
			default: async ({ code }) => {
				events.push('minify');
				return code.trim();
			},
		},
		{
			setup: async () => {
				events.push('setup');
				await delay(60);
			},
			teardown: async () => {
				events.push('teardown');
				await delay(60);
			},
		},
	);

	const result = await measureMinifier(minifier, minifier.instances.default, {
		code: '  const x = 1;  ',
		filePath: 'sample.js',
	});

	expect(events).toStrictEqual(['setup', 'minify', 'teardown']);
	expect(result.code).toBe('const x = 1;');
	expect(result.time).toBeLessThan(40);
});

test('runs teardown when minification throws', async () => {
	let tornDown = false;
	const minifier = createMinifier(
		'failing-minifier',
		{
			default: () => {
				throw new Error('boom');
			},
		},
		{
			setup: () => {},
			teardown: () => {
				tornDown = true;
			},
		},
	);

	await expect(measureMinifier(minifier, minifier.instances.default, {
		code: 'const x = 1;',
		filePath: 'sample.js',
	})).rejects.toThrow('boom');
	expect(tornDown).toBe(true);
});

// Composer-backed minifiers are not covered here: CI runs tests without `composer install`
test('loads local metadata without fetch', async () => {
	using stack = new DisposableStack();
	const originalFetch = globalThis.fetch;
	stack.defer(() => {
		globalThis.fetch = originalFetch;
	});
	globalThis.fetch = () => {
		throw new Error('unexpected fetch');
	};
	const esbuild = await getMinifier('esbuild');
	expect(esbuild.meta.name).toBe('esbuild');
	const wrapper = await fs.readFile(new URL('../../minifiers/esbuild.ts', import.meta.url));
	const createMinifierFile = await fs.readFile(new URL('../../utils/create-minifier.ts', import.meta.url));
	const runner = await fs.readFile(new URL('../../utils/run-minifier.ts', import.meta.url));
	const hash = crypto
		.createHash('sha256')
		.update(wrapper)
		.update('\0utils/create-minifier.ts\0')
		.update(createMinifierFile)
		.update('\0utils/run-minifier.ts\0')
		.update(runner);
	expect(esbuild.configHash).toBe(hash.digest('hex').slice(0, 10));
});

test('bun preserves process.env.NODE_ENV checks instead of inlining them', async () => {
	const bun = await getMinifier('bun');
	await using fixture = await createFixture({
		'input.js': 'if (process.env.NODE_ENV !== "production") { exports.ok = true; }\n',
	});
	const output = await bun.instances.default({
		code: '',
		filePath: fixture.getPath('input.js'),
	});
	expect(output).toContain('process.env.NODE_ENV');
	expect(output).toContain('exports.ok');
});

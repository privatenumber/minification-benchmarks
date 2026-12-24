import vm from 'node:vm';
import assert from 'node:assert/strict';
import type * as terser from 'terser';
import { defineTest } from '../../utils/define-test.ts';

export default defineTest<typeof terser>({
	run: async ({ minify }) => {
		const folded = await minify('l(true)');
		assert.strictEqual(folded.code, 'l(!0);');

		const source = `
			class Greeter {
				constructor(greetingPrefix) {
					this.prefix = greetingPrefix;
				}
				async greet({ recipientName = "world" } = {}) {
					const unusedLocalValue = 999;
					if (false) {
						throw new Error("unreachable branch");
					}
					const formatMessage = (targetName) => \`\${this.prefix}, \${targetName}!\`;
					return formatMessage(recipientName);
				}
			}
			const instance = new Greeter("Hello");
			Promise.all([instance.greet(), instance.greet({ recipientName: "Terser" })]);
		`;

		const result = await minify(source, {
			compress: true,
			mangle: true,
		});
		assert.ok(result.code);
		assert.ok(result.code.length < source.length);
		assert.ok(!result.code.includes('unusedLocalValue'));
		assert.ok(!result.code.includes('unreachable branch'));
		assert.ok(!result.code.includes('greetingPrefix'));
		assert.ok(!result.code.includes('formatMessage'));

		const messages = await vm.runInNewContext(result.code) as string[];
		assert.deepStrictEqual(Array.from(messages), ['Hello, world!', 'Hello, Terser!']);
	},
});

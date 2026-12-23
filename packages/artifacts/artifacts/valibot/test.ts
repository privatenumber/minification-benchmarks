import assert from 'node:assert/strict';
import type * as valibot from 'valibot';
import { defineTest } from '../../utils/define-test.ts';

export default defineTest<typeof valibot>({
	run: async ({
		object,
		objectAsync,
		string,
		number,
		optional,
		pipe,
		trim,
		minLength,
		email,
		transform,
		checkAsync,
		pipeAsync,
		parse,
		safeParse,
		parseAsync,
	}) => {
		const userSchema = object({
			name: pipe(string(), trim(), minLength(2)),
			email: pipe(string(), email()),
			score: optional(pipe(number(), transform(value => value * 2)), 10),
		});

		const parsed = parse(userSchema, {
			name: '  Ada  ',
			email: 'ada@example.com',
		});
		assert.deepEqual(parsed, {
			name: 'Ada',
			email: 'ada@example.com',
			score: 20,
		});

		const invalid = safeParse(userSchema, {
			name: 'A',
			email: 'not-an-email',
		});
		assert.equal(invalid.success, false);
		assert.equal(invalid.issues.length, 2);

		const asyncSchema = objectAsync({
			handle: pipeAsync(
				string(),
				checkAsync(async value => value.startsWith('@'), 'Must start with @'),
			),
		});
		const asyncParsed = await parseAsync(asyncSchema, { handle: '@ada' });
		assert.deepEqual(asyncParsed, { handle: '@ada' });
	},
});

import assert from 'node:assert/strict';
import type lodash from 'lodash';
import { defineTest } from '../../utils/define-test.ts';

export default defineTest<typeof lodash>({
	run: (_) => {
		assert.strictEqual(_.flow([_.add, (x: number) => x * x])(2, 3), 25);

		const original = { nested: { items: [1, { count: 2 }] } };
		// eslint-disable-next-line unicorn/prefer-structured-clone -- testing lodash cloneDeep
		const cloned = _.cloneDeep(original);
		assert.deepStrictEqual(cloned, original);
		assert.notStrictEqual(cloned.nested, original.nested);
		cloned.nested.items[0] = 99;
		assert.strictEqual(original.nested.items[0], 1);

		const merged = _.merge(
			{
				a: {
					x: 1,
					y: 2,
				},
				list: [1, 2],
			},
			{
				a: {
					y: 20,
					z: 30,
				},
				list: [10],
			},
		);
		assert.deepStrictEqual(merged, {
			a: {
				x: 1,
				y: 20,
				z: 30,
			},
			list: [10, 2],
		});

		const target: Record<string, unknown> = {};
		_.set(target, 'a.b[1].c', 42);
		assert.strictEqual(_.get(target, 'a.b[1].c'), 42);
		assert.strictEqual(_.get(target, 'a.missing', 'fallback'), 'fallback');

		const grouped = _.groupBy(
			[
				{
					kind: 'a',
					value: 1,
				},
				{
					kind: 'b',
					value: 2,
				},
				{
					kind: 'a',
					value: 3,
				},
			],
			'kind',
		);
		assert.deepStrictEqual(grouped, {
			a: [
				{
					kind: 'a',
					value: 1,
				},
				{
					kind: 'a',
					value: 3,
				},
			],
			b: [
				{
					kind: 'b',
					value: 2,
				},
			],
		});

		const unique = _.uniqBy(
			[
				{
					id: 1,
					label: 'first',
				},
				{
					id: 2,
					label: 'second',
				},
				{
					id: 1,
					label: 'duplicate',
				},
			],
			'id',
		);
		assert.deepStrictEqual(unique, [
			{
				id: 1,
				label: 'first',
			},
			{
				id: 2,
				label: 'second',
			},
		]);

		const curried = _.curry((a: number, b: number, c: number) => (a * 100) + (b * 10) + c);
		assert.strictEqual(curried(1)(2, 3), 123);
		assert.strictEqual(curried(4, 5)(6), 456);

		const calls: number[] = [];
		const debounced = _.debounce((value: number) => {
			calls.push(value);
		}, 100);
		debounced(1);
		debounced(2);
		assert.deepStrictEqual(calls, []);
		debounced.flush();
		assert.deepStrictEqual(calls, [2]);

		debounced(3);
		debounced.cancel();
		debounced.flush();
		assert.deepStrictEqual(calls, [2]);
	},
});

import assert from 'node:assert/strict';
import type * as bson from 'bson';
import { defineTest } from '../../utils/define-test.ts';

export default defineTest<typeof bson>({
	run: ({
		serialize,
		deserialize,
		ObjectId,
		Long,
		Decimal128,
		Binary,
		EJSON,
	}) => {
		const id = new ObjectId('65f0c1a2b3c4d5e6f7a8b9c0');
		const document = {
			_id: id,
			count: Long.fromBigInt(9_007_199_254_740_993n),
			amount: Decimal128.fromString('12345.67'),
			payload: new Binary(new Uint8Array([1, 2, 3, 4])),
			tags: ['esm', 'modern'],
			nested: { ok: true },
		};

		const bytes = serialize(document);
		const roundTripped = deserialize(bytes, { promoteLongs: false });

		assert.equal(roundTripped._id.toHexString(), '65f0c1a2b3c4d5e6f7a8b9c0');
		assert.equal(roundTripped.count.toBigInt(), 9_007_199_254_740_993n);
		assert.equal(roundTripped.amount.toString(), '12345.67');
		assert.deepEqual([...roundTripped.payload.buffer], [1, 2, 3, 4]);
		assert.deepEqual(roundTripped.tags, ['esm', 'modern']);
		assert.equal(roundTripped.nested.ok, true);

		const extendedJson = EJSON.stringify({ id });
		const parsedExtended = EJSON.parse(extendedJson) as { id: InstanceType<typeof ObjectId> };
		assert.equal(parsedExtended.id.toHexString(), id.toHexString());
	},
});

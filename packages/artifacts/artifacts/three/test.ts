import assert from 'node:assert/strict';
import type three from 'three';
import { defineTest } from '../../utils/define-test.ts';

const assertClose = (actual: number, expected: number, epsilon = 1e-6) => {
	assert.ok(
		Math.abs(actual - expected) <= epsilon,
		`Expected ${actual} to be within ${epsilon} of ${expected}`,
	);
};

export default defineTest<typeof three>({
	run: ({
		Vector2,
		Vector3,
		Quaternion,
		Matrix4,
		Box3,
		BufferGeometry,
		BufferAttribute,
	}) => {
		const vector2 = new Vector2(3, 4);
		assert.strictEqual(vector2.manhattanDistanceTo(new Vector2(11, 38)), 42);
		assert.strictEqual(vector2.length(), 5);

		const cross = new Vector3(1, 0, 0).cross(new Vector3(0, 1, 0));
		assert.deepStrictEqual(cross.toArray(), [0, 0, 1]);

		// Rotate (1, 0, 0) +90deg around Z -> (0, 1, 0), scale 2x -> (0, 2, 0), shift +(10, 20, 30)
		const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
		const matrix = new Matrix4().compose(
			new Vector3(10, 20, 30),
			rotation,
			new Vector3(2, 2, 2),
		);
		const transformed = new Vector3(1, 0, 0).applyMatrix4(matrix);
		assertClose(transformed.x, 10);
		assertClose(transformed.y, 22);
		assertClose(transformed.z, 30);

		using cleanup = new DisposableStack();
		const geometry = cleanup.adopt(new BufferGeometry(), resource => resource.dispose());
		geometry.setAttribute(
			'position',
			new BufferAttribute(new Float32Array([0, 0, 0, 2, 4, 6, -1, 3, 2]), 3),
		);
		geometry.computeBoundingBox();
		assert.ok(geometry.boundingBox);

		const box = new Box3().copy(geometry.boundingBox);
		assert.deepStrictEqual(box.min.toArray(), [-1, 0, 0]);
		assert.deepStrictEqual(box.max.toArray(), [2, 4, 6]);
		assert.deepStrictEqual(box.getSize(new Vector3()).toArray(), [3, 4, 6]);
		assert.strictEqual(box.containsPoint(new Vector3(0, 2, 3)), true);
		assert.strictEqual(box.containsPoint(new Vector3(5, 2, 3)), false);
	},
});

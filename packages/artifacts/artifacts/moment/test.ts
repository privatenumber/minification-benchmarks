import assert from 'node:assert/strict';
import type moment from 'moment';
import { defineTest } from '../../utils/define-test.ts';

export default defineTest<typeof moment>({
	run: (moment) => {
		const base = moment.utc('2024-02-28T10:30:00Z', moment.ISO_8601, true);
		assert.strictEqual(base.isValid(), true);
		assert.strictEqual(base.format('YYYY-MM-DD HH:mm'), '2024-02-28 10:30');

		// 2024 is a leap year: +2 days crosses Feb 29 into Mar 1
		const later = base.clone().add(2, 'days').add(3, 'hours');
		assert.strictEqual(later.format('YYYY-MM-DD HH:mm'), '2024-03-01 13:30');

		const earlier = later.clone().subtract(1, 'month');
		assert.strictEqual(earlier.format('YYYY-MM-DD HH:mm'), '2024-02-01 13:30');

		assert.strictEqual(later.diff(base, 'days'), 2);
		assert.strictEqual(later.diff(base, 'hours'), 51);
		assert.strictEqual(base.isBefore(later), true);
		assert.strictEqual(later.isBefore(base), false);
		assert.strictEqual(earlier.isBefore(base), true);

		assert.strictEqual(moment.duration('9.22:23:24.25').asSeconds(), 858_204.25);
		assert.strictEqual(moment.duration(90, 'minutes').asHours(), 1.5);
	},
});

import assert from 'node:assert/strict';
import type { SemanticsCase } from './types.ts';

export const semanticsCases: SemanticsCase[] = [
	{
		id: 'direct-eval',
		title: 'Direct eval() local scope',
		category: 'core-safety',
		description: 'Direct eval() must read and introduce local bindings without mangling them away.',
		format: 'cjs',
		code: `
module.exports = function runDirectEval(input) {
	var localSecret = input * 2;
	var readLocal = eval('localSecret + 10');
	eval('var injectedValue = localSecret + 5;');
	return [readLocal, injectedValue];
};
`,
		verify: (exported) => {
			const run = exported as (input: number) => [number, number];
			assert.deepEqual(run(7), [24, 19]);
			assert.deepEqual(run(0), [10, 5]);
		},
	},
	{
		id: 'tdz',
		title: 'Temporal Dead Zone (let/const)',
		category: 'core-safety',
		description: 'Accessing let/const bindings before initialization must throw ReferenceError.',
		format: 'cjs',
		code: `
module.exports = function runTdz(trigger) {
	var errors = [];
	try {
		(function (first = second, second = 1) {
			return first + second;
		})();
	} catch (error) {
		errors.push(error.name);
	}

	let outerValue = 'outer';
	{
		const readInner = () => outerValue;
		try {
			if (trigger) {
				readInner();
			}
		} catch (error) {
			errors.push(error.name);
		}
		let outerValue = 'inner';
		errors.push(readInner(), outerValue);
	}
	return errors;
};
`,
		verify: (exported) => {
			const run = exported as (trigger: boolean) => string[];
			assert.deepEqual(run(true), ['ReferenceError', 'ReferenceError', 'inner', 'inner']);
		},
	},
	{
		id: 'arguments-aliasing',
		title: 'Sloppy-mode arguments aliasing',
		category: 'core-safety',
		description: 'In non-strict functions, parameter bindings and arguments indices alias each other.',
		format: 'cjs',
		code: `
module.exports = function runArgumentsAliasing(first, second) {
	arguments[0] = first + 10;
	second = second * 3;
	return [first, arguments[1], arguments.length];
};
`,
		verify: (exported) => {
			const run = exported as (first: number, second: number) => [number, number, number];
			assert.deepEqual(run(5, 4), [15, 12, 2]);
		},
	},
	{
		id: 'optional-chaining',
		title: 'Optional chaining (?.) & delete a?.b',
		category: 'modern-syntax',
		description: 'Optional chaining must short-circuit side effects and support delete a?.b.',
		format: 'cjs',
		code: `
module.exports = function runOptionalChaining(target) {
	const log = [];
	const bump = (label) => {
		log.push(label);
		return 'key';
	};
	const missing = target.missing;
	const r1 = missing?.[bump('index')];
	const r2 = missing?.nested.deep(bump('call'));
	const r3 = missing?.(bump('direct'));
	const delNull = delete missing?.prop;
	const present = { prop: 1, keep: 2 };
	const delPresent = delete present?.prop;
	const presentResult = target.present?.value?.(3);
	return {
		log,
		r1,
		r2,
		r3,
		delNull,
		delPresent,
		hasProp: 'prop' in present,
		keep: present.keep,
		presentResult,
	};
};
`,
		verify: (exported) => {
			const run = exported as (target: {
				missing: null | undefined;
				present: { value: (n: number) => number };
			}) => Record<string, unknown>;
			assert.deepEqual(
				run({
					missing: null,
					present: { value: n => n * 7 },
				}),
				{
					log: [],
					r1: undefined,
					r2: undefined,
					r3: undefined,
					delNull: true,
					delPresent: true,
					hasProp: false,
					keep: 2,
					presentResult: 21,
				},
			);
		},
	},
	{
		id: 'nullish-coalescing',
		title: 'Nullish coalescing (??) vs falsy values',
		category: 'modern-syntax',
		description: 'Nullish coalescing must fall back only for null and undefined, preserving 0, "", false, and NaN.',
		format: 'cjs',
		code: `
module.exports = function runNullish(values) {
	const results = values.map(value => value ?? 'fallback');
	const constantZero = 0 ?? 'fallback';
	const constantEmpty = '' ?? 'fallback';
	const constantFalse = false ?? 'fallback';
	const constantNull = null ?? 'fallback';
	return {
		results,
		constants: [constantZero, constantEmpty, constantFalse, constantNull],
	};
};
`,
		verify: (exported) => {
			const run = exported as (values: unknown[]) => {
				results: unknown[];
				constants: unknown[];
			};
			const output = run([0, '', false, Number.NaN, null, undefined, 'ok']);
			assert.equal(output.results[0], 0);
			assert.equal(output.results[1], '');
			assert.equal(output.results[2], false);
			assert.equal(Number.isNaN(output.results[3]), true);
			assert.equal(output.results[4], 'fallback');
			assert.equal(output.results[5], 'fallback');
			assert.equal(output.results[6], 'ok');
			assert.deepEqual(output.constants, [0, '', false, 'fallback']);
		},
	},
	{
		id: 'private-class-fields',
		title: 'Class #private fields, methods & brand checks',
		category: 'modern-syntax',
		description: 'Private fields, private methods, and #field in obj brand checks must survive minification.',
		format: 'cjs',
		code: `
class Vault {
	#secret;

	constructor(initial) {
		this.#secret = initial;
	}

	#double() {
		return this.#secret * 2;
	}

	read() {
		return this.#double();
	}

	static isVault(candidate) {
		return Boolean(candidate) && typeof candidate === 'object' && #secret in candidate;
	}
}

module.exports = function runPrivateClass(initial) {
	const vault = new Vault(initial);
	return {
		value: vault.read(),
		isInstance: Vault.isVault(vault),
		isPlain: Vault.isVault({ secret: initial }),
	};
};
`,
		verify: (exported) => {
			const run = exported as (initial: number) => {
				value: number;
				isInstance: boolean;
				isPlain: boolean;
			};
			assert.deepEqual(run(21), {
				value: 42,
				isInstance: true,
				isPlain: false,
			});
		},
	},
	{
		id: 'class-static-blocks',
		title: 'Class static {} blocks & init order',
		category: 'modern-syntax',
		description: 'Class static initialization blocks and static fields must run in exact source order with private access.',
		format: 'cjs',
		code: `
module.exports = function runStaticBlocks() {
	const order = [];
	const record = (step, value) => {
		order.push(step);
		return value;
	};

	class Configured {
		static #seed = record('private-field', 10);

		static first = record('field-1', 1);

		static {
			order.push('block-1');
			this.computed = this.first + Configured.#seed;
		}

		static second = record('field-2', this.computed + 5);

		static {
			order.push('block-2');
			this.finalValue = this.second * 2;
		}
	}

	return {
		order,
		computed: Configured.computed,
		second: Configured.second,
		finalValue: Configured.finalValue,
	};
};
`,
		verify: (exported) => {
			const run = exported as () => {
				order: string[];
				computed: number;
				second: number;
				finalValue: number;
			};
			assert.deepEqual(run(), {
				order: ['private-field', 'field-1', 'block-1', 'field-2', 'block-2'],
				computed: 11,
				second: 16,
				finalValue: 32,
			});
		},
	},
	{
		id: 'bigint',
		title: 'BigInt literals & arithmetic',
		category: 'modern-syntax',
		description: 'BigInt literals (0n, 1n, -1n), precision beyond 2^53, and BigInt semantics must remain intact.',
		format: 'cjs',
		code: `
module.exports = function runBigInt(step) {
	const zero = 0n;
	const one = 1n;
	const neg = -1n;
	const large = 9007199254740993n + BigInt(step);
	const mask = (one << 64n) - one;
	const lowByte = Number(large & 0xffn);
	return {
		zeroType: typeof zero,
		zeroBool: Boolean(zero),
		oneBool: Boolean(one),
		sum: zero + one + neg,
		large: large.toString(),
		mask: mask.toString(16),
		lowByte,
	};
};
`,
		verify: (exported) => {
			const run = exported as (step: number) => Record<string, unknown>;
			assert.deepEqual(run(1), {
				zeroType: 'bigint',
				zeroBool: false,
				oneBool: true,
				sum: 0n,
				large: '9007199254740994',
				mask: 'ffffffffffffffff',
				lowByte: 2,
			});
		},
	},
	{
		id: 'unicode-and-regex',
		title: 'Unicode identifiers, astral strings & /u, /v regex',
		category: 'modern-syntax',
		description: 'Unicode identifiers, astral plane code points, and ES2015 /u & ES2024 /v RegExp flags must work.',
		format: 'cjs',
		code: String.raw`
module.exports = function runUnicode(offset) {
	const π = offset + 3;
	const café = offset + 4;
	const rocket = '🚀';
	const greekRegex = /^\p{Script=Greek}+$/u;
	const asciiNoDigits = /^[\p{ASCII}--[0-9]]+$/v;
	return {
		sum: π + café,
		rocketLength: rocket.length,
		rocketChars: [...rocket].length,
		greekMatch: greekRegex.test('αβγ'),
		greekFail: greekRegex.test('abc'),
		vLetters: asciiNoDigits.test('hello'),
		vDigits: asciiNoDigits.test('hello1'),
	};
};
`,
		verify: (exported) => {
			const run = exported as (offset: number) => Record<string, unknown>;
			assert.deepEqual(run(1), {
				sum: 9,
				rocketLength: 2,
				rocketChars: 1,
				greekMatch: true,
				greekFail: false,
				vLetters: true,
				vDigits: false,
			});
		},
	},
	{
		id: 'asi-edge-cases',
		title: String.raw`ASI (return\n, postfix ++, regex after block)`,
		category: 'core-safety',
		description: 'Automatic Semicolon Insertion boundaries must not merge across restricted productions or regex literals.',
		format: 'cjs',
		code: `
module.exports = function runAsi() {
	function returnUndefined() {
		return
		42
	}

	let first = 1
	let second = 2
	first
	++
	second

	let matched = false
	if (true) {}
	/abc/g.test('abc') && (matched = true)

	return {
		returned: returnUndefined(),
		first,
		second,
		matched,
	}
}
`,
		verify: (exported) => {
			const run = exported as () => Record<string, unknown>;
			assert.deepEqual(run(), {
				returned: undefined,
				first: 1,
				second: 3,
				matched: true,
			});
		},
	},
	{
		id: 'try-catch-finally',
		title: 'try / catch / finally return override',
		category: 'core-safety',
		description: 'finally return overrides try/catch returns and captures return values before finally mutations.',
		format: 'cjs',
		code: `
module.exports = function runTryFinally() {
	function overrideReturn() {
		try {
			return 'from-try';
		} finally {
			return 'from-finally';
		}
	}

	function suppressThrow() {
		try {
			throw new Error('boom');
		} finally {
			return 'suppressed';
		}
	}

	const log = [];
	function snapshotBeforeFinally() {
		let value = 1;
		try {
			return value;
		} finally {
			value = 2;
			log.push(value);
		}
	}

	return {
		override: overrideReturn(),
		suppressed: suppressThrow(),
		snapshot: snapshotBeforeFinally(),
		log,
	};
};
`,
		verify: (exported) => {
			const run = exported as () => Record<string, unknown>;
			assert.deepEqual(run(), {
				override: 'from-finally',
				suppressed: 'suppressed',
				snapshot: 1,
				log: [2],
			});
		},
	},
	{
		id: 'for-let-closure',
		title: 'for (let i = 0; ...) per-iteration closure',
		category: 'core-safety',
		description: 'Each iteration of a for-let loop must bind a fresh lexical environment for closures.',
		format: 'cjs',
		code: `
module.exports = function runForLetClosure(limit) {
	const readers = [];
	for (let index = 0; index < limit; index += 1) {
		readers.push(() => index);
	}
	return readers.map(reader => reader());
};
`,
		verify: (exported) => {
			const run = exported as (limit: number) => number[];
			assert.deepEqual(run(4), [0, 1, 2, 3]);
		},
	},
	{
		id: 'pure-annotations',
		title: '/*#__PURE__*/ annotations vs side effects',
		category: 'core-safety',
		description: 'Arguments inside unused /*#__PURE__*/ calls and unannotated side-effect calls must still execute.',
		format: 'cjs',
		code: `
module.exports = function runPureAnnotations() {
	const log = [];
	const pureFactory = value => ({ wrapped: value });
	const record = (label) => {
		log.push(label);
		return label;
	};

	/*#__PURE__*/ pureFactory(record('pure-arg'));
	record('unannotated');
	const kept = /*#__PURE__*/ pureFactory(record('used-pure'));

	return {
		log,
		kept: kept.wrapped,
	};
};
`,
		verify: (exported) => {
			const run = exported as () => {
				log: string[];
				kept: string;
			};
			assert.deepEqual(run(), {
				log: ['pure-arg', 'unannotated', 'used-pure'],
				kept: 'used-pure',
			});
		},
	},
	{
		id: 'getters-and-proxy',
		title: 'Getter/setter & Proxy side-effect preservation',
		category: 'core-safety',
		description: 'Property accesses and assignments on objects with getters, setters, or Proxies must not be dropped.',
		format: 'cjs',
		code: `
module.exports = function runGettersAndProxy() {
	const log = [];
	const host = {
		get trigger() {
			log.push('get');
			return 1;
		},
		set trigger(value) {
			log.push('set:' + value);
		},
	};

	host.trigger;
	host.trigger = 9;

	const proxy = new Proxy({ a: 1 }, {
		get(target, property) {
			log.push('proxy-get:' + String(property));
			return target[property];
		},
		has(target, property) {
			log.push('proxy-has:' + String(property));
			return property in target;
		},
	});

	proxy.a;
	const present = 'a' in proxy;

	return {
		log,
		present,
	};
};
`,
		verify: (exported) => {
			const run = exported as () => {
				log: string[];
				present: boolean;
			};
			assert.deepEqual(run(), {
				log: ['get', 'set:9', 'proxy-get:a', 'proxy-has:a'],
				present: true,
			});
		},
	},
	{
		id: 'with-statement',
		title: 'Sloppy-mode with dynamic scope',
		category: 'core-safety',
		description: 'with statements dynamically resolve identifiers against the target object in non-strict mode.',
		format: 'cjs',
		code: `
module.exports = function runWith(scopeObject) {
	var fallback = 'outer';
	var resolved;
	with (scopeObject) {
		resolved = targetValue + ':' + fallback;
		targetValue = 'updated';
	}
	return [resolved, scopeObject.targetValue, fallback];
};
`,
		verify: (exported) => {
			const run = exported as (scopeObject: { targetValue: string }) => string[];
			assert.deepEqual(run({ targetValue: 'initial' }), ['initial:outer', 'updated', 'outer']);
		},
	},
	{
		id: 'function-length-and-name',
		title: 'Function.prototype.length & .name (strict spec)',
		category: 'strict-spec',
		description: 'Spec-strict check for Function.prototype.name and .length; most minifiers intentionally mangle .name for smaller output unless keepNames/keep_fnames is enabled.',
		format: 'cjs',
		code: `
module.exports = function runFunctionMeta() {
	function namedDeclaration(first, unusedSecond) {
		return first;
	}
	const inferredArrow = (first, withDefault = 1, afterDefault) => first + withDefault;
	return {
		declarationName: namedDeclaration.name,
		declarationLength: namedDeclaration.length,
		arrowName: inferredArrow.name,
		arrowLength: inferredArrow.length,
	};
};
`,
		verify: (exported) => {
			const run = exported as () => {
				declarationName: string;
				declarationLength: number;
				arrowName: string;
				arrowLength: number;
			};
			assert.deepEqual(run(), {
				declarationName: 'namedDeclaration',
				declarationLength: 2,
				arrowName: 'inferredArrow',
				arrowLength: 1,
			});
		},
	},
	{
		id: 'sparse-arrays',
		title: 'Sparse array holes ([1, , 3] vs undefined)',
		category: 'core-safety',
		description: 'Elided sparse array holes must remain absent properties and not become explicit undefined elements.',
		format: 'cjs',
		code: `
module.exports = function runSparseArrays() {
	const sparse = [1, , 3];
	const dense = [1, undefined, 3];
	const trailing = [1, , ,];
	const mapped = sparse.map(() => 'filled');
	return {
		sparseHasHole: !(1 in sparse),
		sparseLength: sparse.length,
		denseHasIndex: 1 in dense,
		trailingLength: trailing.length,
		mappedHasHole: !(1 in mapped),
		mappedZero: mapped[0],
		mappedTwo: mapped[2],
	};
};
`,
		verify: (exported) => {
			const run = exported as () => Record<string, unknown>;
			assert.deepEqual(run(), {
				sparseHasHole: true,
				sparseLength: 3,
				denseHasIndex: true,
				trailingLength: 3,
				mappedHasHole: true,
				mappedZero: 'filled',
				mappedTwo: 'filled',
			});
		},
	},
	{
		id: 'numeric-separators-logical-assign',
		title: 'Numeric separators & logical assignment (&&=, ||=, ??=)',
		category: 'modern-syntax',
		description: 'Numeric separators and short-circuiting logical assignments (avoiding setter writes when short-circuited) must be preserved.',
		format: 'cjs',
		code: `
module.exports = function runLogicalAssign() {
	const million = 1_000_000;
	const hex = 0xFF_FF;
	const big = 1_000_000n;
	const log = [];
	const rhs = (label, value) => {
		log.push('rhs:' + label);
		return value;
	};

	const store = {
		_truthy: 1,
		_falsy: 0,
		_nullish: null,
		get truthy() {
			log.push('get:truthy');
			return this._truthy;
		},
		set truthy(value) {
			log.push('set:truthy:' + value);
			this._truthy = value;
		},
		get falsy() {
			log.push('get:falsy');
			return this._falsy;
		},
		set falsy(value) {
			log.push('set:falsy:' + value);
			this._falsy = value;
		},
		get nullish() {
			log.push('get:nullish');
			return this._nullish;
		},
		set nullish(value) {
			log.push('set:nullish:' + value);
			this._nullish = value;
		},
	};

	// Short-circuited: must NOT call rhs or setter
	store.truthy ||= rhs('or-skip', 9);
	store.falsy &&= rhs('and-skip', 9);
	store.falsy ??= rhs('nullish-skip', 9);

	// Not short-circuited: must call rhs and setter
	store.nullish ??= rhs('nullish-set', 42);
	store.truthy &&= rhs('and-set', 7);

	return {
		million,
		hex,
		big: big.toString(),
		truthy: store._truthy,
		falsy: store._falsy,
		nullish: store._nullish,
		log,
	};
};
`,
		verify: (exported) => {
			const run = exported as () => Record<string, unknown>;
			assert.deepEqual(run(), {
				million: 1_000_000,
				hex: 65_535,
				big: '1000000',
				truthy: 7,
				falsy: 0,
				nullish: 42,
				log: [
					'get:truthy',
					'get:falsy',
					'get:falsy',
					'get:nullish',
					'rhs:nullish-set',
					'set:nullish:42',
					'get:truthy',
					'rhs:and-set',
					'set:truthy:7',
				],
			});
		},
	},
];

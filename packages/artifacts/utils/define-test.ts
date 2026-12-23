export type Test<T = unknown> = {
	run: (exports: T) => void | Promise<void>;
};

export const defineTest = <T>(
	test: Test<T>,
) => test;

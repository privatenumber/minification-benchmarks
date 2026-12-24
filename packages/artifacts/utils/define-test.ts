export type Test<T = unknown> = {
	run: (exports: T) => void | Promise<void>;
} | {
	runWithDom: (exports: T, container: HTMLDivElement) => void | Promise<void>;
};

export const defineTest = <T>(
	test: Test<T>,
) => test;

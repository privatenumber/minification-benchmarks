/* eslint-disable no-console */
export const blockConsole = () => {
	const originals = {
		log: console.log,
		info: console.info,
		debug: console.debug,
		warn: console.warn,
		error: console.error,
	};

	const debug = (...args: unknown[]) => {
		if (process.env.DEBUG) {
			originals.log.apply(console, args);
		}
	};

	console.log = debug;
	console.info = debug;
	console.debug = debug;
	console.warn = debug;
	console.error = debug;

	const restore = () => {
		console.log = originals.log;
		console.info = originals.info;
		console.debug = originals.debug;
		console.warn = originals.warn;
		console.error = originals.error;
	};

	return {
		[Symbol.dispose]: restore,
		...originals,
	};
};
/* eslint-enable no-console */

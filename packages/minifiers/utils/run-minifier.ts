import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';

const formatCommand = (
	command: string,
	args: string[],
) => [command, ...args]
	.map(part => (/[^\w./-]/.test(part) ? `'${part.replaceAll('\'', String.raw`'\''`)}'` : part))
	.join(' ');

export const runMinifier = async (
	command: string,
	args: string[],
	options: {
		input?: string;
	} = {},
) => {
	const child = spawn(command, args, {
		stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
	});

	const closePromise = once(child, 'close');
	const stdoutPromise = text(child.stdout!);
	const stderrPromise = text(child.stderr!);

	if (options.input !== undefined && child.stdin) {
		child.stdin.on('error', (error: NodeJS.ErrnoException) => {
			// Ignore expected EPIPE / premature close if the subprocess exits before consuming all stdin.
			if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
				child.emit('error', error);
			}
		});
		child.stdin.end(options.input);
	}

	const commandLine = formatCommand(command, args);
	let exitCode: number | null;
	let signal: NodeJS.Signals | null;
	let stdout: string;
	let stderr: string;

	try {
		[[exitCode, signal], stdout, stderr] = await Promise.all([
			closePromise,
			stdoutPromise,
			stderrPromise,
		]);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Command failed: ${commandLine}\n${message}`, { cause: error });
	}

	if (exitCode === 0 && signal === null) {
		return stdout;
	}

	const summary = signal === null
		? `Command failed with exit code ${exitCode}: ${commandLine}`
		: `Command was terminated with ${signal}: ${commandLine}`;

	throw new Error([stderr.trimEnd(), summary].filter(Boolean).join('\n'));
};

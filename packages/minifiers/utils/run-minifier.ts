import { spawn } from 'node:child_process';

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
) => await new Promise<string>((resolve, reject) => {
	const child = spawn(command, args, {
		stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
	});

	const stdoutChunks: Buffer[] = [];
	const stderrChunks: Buffer[] = [];
	let settled = false;

	const finishError = (error: Error) => {
		if (!settled) {
			settled = true;
			reject(error);
		}
	};

	child.stdout?.on('data', (chunk: Buffer) => {
		stdoutChunks.push(chunk);
	});

	child.stderr?.on('data', (chunk: Buffer) => {
		stderrChunks.push(chunk);
	});

	if (options.input !== undefined && child.stdin) {
		child.stdin.on('error', (error: NodeJS.ErrnoException) => {
			// Ignore expected EPIPE / premature close if the subprocess exits before consuming all stdin.
			if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_PREMATURE_CLOSE') {
				finishError(error);
			}
		});
		child.stdin.end(options.input);
	}

	child.on('error', (error) => {
		const commandLine = formatCommand(command, args);
		finishError(new Error(`Command failed: ${commandLine}\n${error.message}`, { cause: error }));
	});

	child.on('close', (exitCode, signal) => {
		if (settled) {
			return;
		}
		settled = true;

		if (exitCode === 0 && signal === null) {
			resolve(Buffer.concat(stdoutChunks).toString('utf8'));
			return;
		}

		const stderr = Buffer.concat(stderrChunks).toString('utf8').trimEnd();
		const commandLine = formatCommand(command, args);
		const summary = signal === null
			? `Command failed with exit code ${exitCode}: ${commandLine}`
			: `Command was terminated with ${signal}: ${commandLine}`;

		reject(new Error([stderr, summary].filter(Boolean).join('\n')));
	});
});

import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import type { WorkerMessage } from './worker.ts';

const CLEANUP_GRACE_MS = 200;
const activeProcesses = new Set<number>();

export const killProcessGroup = (pid: number) => {
	try {
		process.kill(-pid, 'SIGKILL');
	} catch (error) {
		const { code } = error as NodeJS.ErrnoException;
		// Darwin returns EPERM when a process group contains only exiting zombies.
		if (code !== 'ESRCH' && code !== 'EPERM') {
			throw error;
		}
	}
};

export const registerProcessGroup = (pid: number) => {
	activeProcesses.add(pid);
};

export const unregisterProcessGroup = (pid: number) => {
	activeProcesses.delete(pid);
};

const hasExited = (child: ChildProcess) => child.exitCode !== null || child.signalCode !== null;

export const shouldHandleWorkerMessage = (child: ChildProcess, message: WorkerMessage<unknown>) => {
	if (!message || typeof message !== 'object') {
		return false;
	}
	// Late progress messages must not restart timers or send commands to a dead worker.
	return !hasExited(child) || message.type === 'done' || message.type === 'error';
};

export const waitForWorkerExit = async (child: ChildProcess) => {
	// IPC can drain after exit, and descendants can hold output pipes open past disconnect.
	await Promise.all([once(child, 'exit'), once(child, 'disconnect')]);
	return {
		code: child.exitCode,
		signal: child.signalCode,
	};
};

export const waitForChildCleanup = async (child: ChildProcess) => {
	if (hasExited(child)) {
		return;
	}
	const exited = once(child, 'exit', { signal: AbortSignal.timeout(CLEANUP_GRACE_MS) });
	if (child.connected) {
		child.disconnect();
	}
	try {
		await exited;
	} finally {
		if (child.pid !== undefined) {
			killProcessGroup(child.pid);
			unregisterProcessGroup(child.pid);
		}
	}
};

process.on('exit', () => {
	for (const pid of activeProcesses) {
		killProcessGroup(pid);
	}
});
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

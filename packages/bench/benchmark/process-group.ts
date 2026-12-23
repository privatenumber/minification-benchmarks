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

process.on('exit', () => {
	for (const pid of activeProcesses) {
		killProcessGroup(pid);
	}
});
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

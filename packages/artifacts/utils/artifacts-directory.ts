import { fileURLToPath } from 'node:url';

export const artifactsDirectory = fileURLToPath(new URL('../artifacts', import.meta.url));

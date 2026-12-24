import { fileURLToPath } from 'node:url';

export const minifiersDirectory = fileURLToPath(new URL('../minifiers', import.meta.url));

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';
import { writeSiteData } from './scripts/build-data.ts';

const siteDirectory = path.dirname(fileURLToPath(import.meta.url));
const siteDataModulePath = path.join(siteDirectory, 'src', 'site-data.ts');
const generatedDataPath = path.join(siteDirectory, 'src', 'generated', 'site-data.json');
const sourceDataPath = path.resolve(siteDirectory, '..', 'data', 'data', 'data.json');

const siteDataPlugin = (): Plugin => ({
	name: 'minification-benchmarks-site-data',
	async load(id) {
		const cleanId = id.split('?')[0];
		if (path.resolve(cleanId) !== siteDataModulePath) {
			return undefined;
		}
		let json: string;
		try {
			json = await fs.readFile(generatedDataPath, 'utf8');
		} catch {
			// Generate on demand if prebuild/predev was bypassed
			await writeSiteData();
			json = await fs.readFile(generatedDataPath, 'utf8');
		}
		return `export const siteData = ${json};`;
	},
	configureServer(server) {
		server.watcher.add(sourceDataPath);
		server.watcher.on('change', async (changedFile) => {
			if (path.resolve(changedFile) !== sourceDataPath) {
				return;
			}
			await writeSiteData();
			const module = server.moduleGraph.getModuleById(siteDataModulePath);
			if (module) {
				server.moduleGraph.invalidateModule(module);
				server.ws.send({ type: 'full-reload' });
			}
		});
	},
});

export default defineConfig({
	base: './',
	plugins: [
		vue(),
		tailwindcss(),
		siteDataPlugin(),
	],
	build: {
		outDir: 'dist',
		emptyOutDir: true,
	},
});

import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const appRoot = resolve('app');
const swPrecache = {
  name: 'odyssey-service-worker-precache',
  apply: 'build' as const,
  closeBundle() {
    const output = resolve('dist');
    const swPath = resolve(output, 'sw.js');
    const sw = readFileSync(swPath, 'utf8');
    const listFiles = (directory: string, prefix = ''): string[] => readdirSync(directory, { withFileTypes: true }).flatMap(item => {
      const relative = `${prefix}${item.name}`;
      return item.isDirectory() ? listFiles(resolve(directory, item.name), `${relative}/`) : [`/${relative}`];
    });
    const assets = ['/', ...listFiles(output).filter(file => file !== '/sw.js')];
    const replacement = sw.replace('/*__PRECACHE_ASSETS__*/[]', JSON.stringify(assets));
    if (replacement === sw) throw new Error('Service worker precache marker missing.');
    writeFileSync(swPath, replacement);
  }
};

export default defineConfig({
  root: appRoot,
  publicDir: resolve('public'),
  plugins: [svelte(), swPrecache],
  build: {
    outDir: '../dist',
    emptyOutDir: true
  },
  server: {
    host: '127.0.0.1',
    fs: { strict: true, allow: [appRoot] }
  },
  preview: { host: '127.0.0.1' },
});

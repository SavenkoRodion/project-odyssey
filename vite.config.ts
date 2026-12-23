import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { resolve } from 'node:path';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const appRoot = resolve('app');
let baseUrl = '/';
const swPrecache: Plugin = {
  name: 'odyssey-service-worker-precache',
  apply: 'build' as const,
  configResolved(config) {
    baseUrl = config.base;
  },
  closeBundle() {
    const output = resolve('dist');
    const swPath = resolve(output, 'sw.js');
    const sw = readFileSync(swPath, 'utf8');
    const listFiles = (directory: string, prefix = ''): string[] => readdirSync(directory, { withFileTypes: true }).flatMap(item => {
      const relative = `${prefix}${item.name}`;
      return item.isDirectory() ? listFiles(resolve(directory, item.name), `${relative}/`) : [`/${relative}`];
    });
    const rootUrl = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const assets = [rootUrl, ...listFiles(output)
      .filter(file => file !== '/sw.js')
      .map(file => `${rootUrl}${file.slice(1)}`)];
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

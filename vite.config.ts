import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

/** Package version and the commit it was built from, e.g. "0.1.0+5e520fe": stamped into every recorded flight. */
function gameVersion(): string {
  const version = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;
  let build = 'dev';
  try {
    build = (process.env.GITHUB_SHA ?? execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString()).trim().slice(0, 7);
  } catch {
    /* not a git checkout: leave it as "dev" */
  }
  return `${version}+${build}`;
}

export default defineConfig({
  define: { __GAME_VERSION__: JSON.stringify(gameVersion()) },
  // Relative asset paths, so the built site works from any folder or host.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: { main: 'index.html' },
    },
  },
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
});

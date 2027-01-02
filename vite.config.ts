import adapter from '@sveltejs/adapter-cloudflare';
import { enhancedImages } from '@sveltejs/enhanced-img';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { FileSystemIconLoader } from 'unplugin-icons/loaders';
import Icons from 'unplugin-icons/vite';
import mkcert from 'vite-plugin-mkcert';
import { defineConfig } from 'vitest/config';
import { bumpVersion } from './src/lib/appVersion.ts';

const useMkcert = process.env.NODE_ENV === 'development';
const pkg = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8'));

const git = (...args: string[]) => execFileSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' }).trim();

// package.json holds the base version; every commit on main since it was last edited bumps it.
const appVersion = () => {
  // CI clones are shallow, and the count needs the history back to that edit.
  if (git('rev-parse', '--is-shallow-repository') === 'true') git('fetch', '--unshallow');
  const base = git('log', '-1', '--first-parent', '--format=%H', '-G^  "version": ', '--', 'package.json');
  // shortcut: --first-parent reads a merge commit's own title (a patch), so squash-merge feature PRs.
  const subjects = git('log', '--first-parent', '--reverse', '--format=%s', `${base}..HEAD`);
  return bumpVersion(pkg.version, subjects ? subjects.split('\n') : []);
};

export default defineConfig({
  optimizeDeps: {
    entries: ['src/**/*.svelte'],
    // /event-map loads these with dynamic import(); pre-bundle them so the dev server
    // doesn't discover them mid-session and force a reload (flaky E2E runs).
    include: ['mapbox-gl', 'fullcalendar', 'fullcalendar/daygrid', 'fullcalendar/list', 'fullcalendar/themes/classic', 'temporal-polyfill/global'],
  },
  plugins: [
    tailwindcss(),
    enhancedImages(),
    sveltekit({
      preprocess: vitePreprocess(),
      compilerOptions: { experimental: { async: true } },
      // No remote bindings in local dev/tests/CI (Workers AI would need Cloudflare credentials): /search falls
      // back to the REST API with a token from .env.local.
      adapter: adapter({ platformProxy: { remoteBindings: false } }),
      experimental: { remoteFunctions: true },
      // Poll every minute (Kit 3 defaults to an hour) so AppUpdateNotifier shows its toast soon after a deploy.
      version: { name: appVersion(), pollInterval: 60_000 },
    }),
    useMkcert ? mkcert() : null,
    Icons({
      compiler: 'svelte',
      autoInstall: true,
      customCollections: {
        custom: FileSystemIconLoader('src/lib/assets/images/icons'),
      },
    }),
  ],
  test: {
    include: ['src/**/*.{test,spec}.{js,ts}'],
  },
});

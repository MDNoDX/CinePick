// Builds a Vercel Build Output API (v3) bundle:
//   .vercel/output/static            <- Vite client build
//   .vercel/output/functions/api.func <- Express app bundled into one ESM file
// Keeps the existing Express server intact; no framework change.
import { build } from 'esbuild';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, '.vercel/output');
const region = process.env.CINEPICK_FUNCTION_REGION || 'sin1'; // Cloud SQL lives in asia-southeast1
const firebaseProject = JSON.parse(fs.readFileSync(path.join(root, 'firebase-applet-config.json'), 'utf8')).projectId;
if (!/^[a-z0-9-]+$/.test(firebaseProject)) throw new Error('Invalid Firebase projectId');

fs.rmSync(out, { recursive: true, force: true });
execSync('npx vite build', { cwd: root, stdio: 'inherit' });
fs.cpSync(path.join(root, 'dist'), path.join(out, 'static'), { recursive: true });

const fnDir = path.join(out, 'functions/api.func');
fs.mkdirSync(fnDir, { recursive: true });
await build({
  entryPoints: [path.join(root, 'server.ts')],
  outfile: path.join(fnDir, 'index.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: false,
  minify: false,
  external: ['vite', 'pg-native', 'lightningcss', 'fsevents'],
  banner: {
    js: "import { createRequire as __cr } from 'module'; const require = __cr(import.meta.url);",
  },
  logLevel: 'warning',
});

fs.writeFileSync(
  path.join(fnDir, '.vc-config.json'),
  JSON.stringify(
    {
      runtime: 'nodejs22.x',
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      shouldAddHelpers: false,
      supportsResponseStreaming: true,
      maxDuration: 60,
      regions: [region],
    },
    null,
    2
  )
);

fs.writeFileSync(
  path.join(out, 'config.json'),
  JSON.stringify(
    {
      version: 3,
      crons: [
        { path: '/api/cron/warm?part=index', schedule: '0 3 * * *' },
        { path: '/api/cron/warm?part=pools', schedule: '20 3 * * *' },
      ],
      routes: [
        { src: '^/assets/(.*)$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
        { src: '^/api/(.*)$', dest: '/api' },
        // Firebase Auth helper pages served from our own host (needed for redirect sign-in
        // in the installed iOS app); transparently proxied, not redirected.
        { src: '^/__/(auth|firebase)/(.*)$', dest: `https://${firebaseProject}.firebaseapp.com/__/$1/$2` },
        { handle: 'filesystem' },
        { src: '^/(.*)$', dest: '/index.html' },
      ],
    },
    null,
    2
  )
);
console.log(`Vercel output ready (function region ${region}).`);

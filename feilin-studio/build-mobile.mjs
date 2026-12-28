// Build the Feilin Picture House Android (Capacitor) web bundle into ./mobile-out
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const origRoot = path.resolve(here, '../app-source');
const origShims = path.join(origRoot, 'mobile/shims');
const origShared = path.join(origRoot, 'src/shared');
const origNodeModules = path.join(origRoot, 'node_modules');
const outRoot = path.join(here, 'mobile/out');
const outAssets = path.join(outRoot, 'assets');
fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outAssets, { recursive: true });

const aliasMap = {
  electron: path.join(origShims, 'electron.ts'),
  'iconv-lite': path.join(origShims, 'iconv-lite.ts'),
  'node:fs': path.join(origShims, 'fs.ts'),
  fs: path.join(origShims, 'fs.ts'),
  'node:fs/promises': path.join(origShims, 'fs.ts'),
  'fs/promises': path.join(origShims, 'fs.ts'),
  'node:path': path.join(origShims, 'path.ts'),
  path: path.join(origShims, 'path.ts'),
  'node:crypto': path.join(origShims, 'crypto.ts'),
  crypto: path.join(origShims, 'crypto.ts'),
};

const mobileResolver = {
  name: 'feilin-mobile-resolver',
  setup(b) {
    b.onResolve({ filter: /^@orig-shims\// }, (args) => ({
      path: path.join(origShims, args.path.slice('@orig-shims/'.length) + '.ts'),
    }));
    b.onResolve({ filter: /^@shared\// }, (args) => ({
      path: path.join(origShared, args.path.slice('@shared/'.length) + '.ts'),
    }));
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      if (aliasMap[args.path]) return { path: aliasMap[args.path] };
      return null;
    });
    b.onResolve({ filter: /\.woff2$/ }, (args) => ({ path: args.path, external: true }));
  },
};

await build({
  entryPoints: [path.join(here, 'mobile/main.jsx')],
  bundle: true,
  format: 'iife',
  target: ['chrome61'],
  jsx: 'automatic',
  minify: true,
  legalComments: 'none',
  nodePaths: [origNodeModules, path.resolve(here, 'node_modules')],
  plugins: [mobileResolver],
  inject: [path.join(here, 'mobile/shims/globals.js')],
  define: {
    'process.env.NODE_ENV': '"production"',
    __APP_VERSION__: '"1.2.33"',
  },
  outfile: path.join(outAssets, 'app.js'),
  logLevel: 'info',
});

// static assets (fonts / images / mascot frames)
for (const dir of ['fonts', 'img', 'frames']) {
  fs.cpSync(path.join(here, 'assets', dir), path.join(outAssets, dir), { recursive: true });
}

// capacitor webview needs to paint dark immediately (avoid white flash before CSS)
fs.writeFileSync(
  path.join(outRoot, 'index.html'),
  `<!doctype html>
<html lang="zh-CN" data-mobile="true">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
    <meta name="theme-color" content="#120f17" />
    <title>菲林放映室 · Feilin Picture House</title>
    <style>html,body{background:#120f17;margin:0;height:100%;}</style>
    <link rel="stylesheet" href="./assets/app.css" />
  </head>
  <body>
    <div id="root"></div>
    <script src="./assets/app.js"></script>
  </body>
</html>
`
);

const total = fs.readdirSync(outAssets, { recursive: true }).length;
console.log('[build-mobile] written to', outRoot, `(${total} entries)`);
// Build the Feilin Picture House renderer into ../app-source/out/renderer
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outRoot = path.resolve(here, '../app-source/out/renderer');
const outAssets = path.join(outRoot, 'assets');
fs.mkdirSync(outAssets, { recursive: true });

// clean old assets
for (const f of fs.readdirSync(outAssets)) {
  fs.rmSync(path.join(outAssets, f), { recursive: true, force: true });
}

const appNodeModules = path.resolve(here, '../app-source/node_modules');

await build({
  entryPoints: [path.join(here, 'src/main.jsx')],
  bundle: true,
  format: 'iife',
  target: ['chrome124'],
  jsx: 'automatic',
  minify: true,
  legalComments: 'none',
  nodePaths: [appNodeModules],
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: path.join(outAssets, 'app.js'),
  logLevel: 'info',
});

// stylesheet: keep url('./fonts/...') untouched so it resolves against the emitted
// assets/app.css next to assets/fonts/ (fonts are copied below)
const keepFontUrls = {
  name: 'keep-font-urls',
  setup(b) {
    b.onResolve({ filter: /\.woff2$/ }, (args) => ({ path: args.path, external: true }));
  },
};
await build({
  entryPoints: [path.join(here, 'src/styles/index.css')],
  bundle: true,
  minify: true,
  plugins: [keepFontUrls],
  outfile: path.join(outAssets, 'app.css'),
  logLevel: 'info',
});

// copy static files
for (const dir of ['fonts', 'img', 'frames']) {
  fs.cpSync(path.join(here, 'assets', dir), path.join(outAssets, dir), { recursive: true });
}

fs.writeFileSync(
  path.join(outRoot, 'index.html'),
  `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: http: https:; media-src 'self' data: blob: file: http: https:; connect-src 'self' data: blob: http: https: ws: wss:; font-src 'self' data:;"
    />
    <title>菲林放映室 · Feilin Picture House</title>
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
console.log('[build] renderer written to', outRoot, `(${total} entries)`);
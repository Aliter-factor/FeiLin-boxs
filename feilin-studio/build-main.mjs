// Build Electron main + preload from app-source TypeScript into app-source/out
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '../app-source');
const base = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  packages: 'external',
  tsconfig: path.join(appRoot, 'tsconfig.node.json'),
  logLevel: 'info',
};

await build({
  ...base,
  entryPoints: [path.join(appRoot, 'src/main/index.ts')],
  outfile: path.join(appRoot, 'out/main/index.js'),
});
await build({
  ...base,
  entryPoints: [path.join(appRoot, 'src/preload/index.ts')],
  outfile: path.join(appRoot, 'out/preload/index.js'),
});
console.log('[build-main] written to app-source/out/main and out/preload');
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'feilin-studio', 'mobile', 'out');
const dst = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'public');

if (!fs.existsSync(path.join(src, 'index.html'))) {
  console.error('未找到移动端构建产物，请先运行 npm run build:mobile');
  process.exit(1);
}

fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });
fs.cpSync(src, dst, { recursive: true });
console.log('[sync-android] copied mobile/out -> android/app/src/main/assets/public');
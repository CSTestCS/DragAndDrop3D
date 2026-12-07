import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist');
fs.mkdirSync(out, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(root, 'src/main.js')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  outfile: path.join(out, 'renderer.js'),
  sourcemap: true,
  logLevel: 'info',
});
for (const f of ['index.html', 'styles.css']) {
  fs.copyFileSync(path.join(root, 'src', f), path.join(out, f));
}
console.log('Build complete.');

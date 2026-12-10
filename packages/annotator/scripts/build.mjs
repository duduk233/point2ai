import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgRoot = path.resolve(__dirname, '..');
const srcDir = path.join(pkgRoot, 'src');
const distDir = path.join(pkgRoot, 'dist');

await mkdir(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(srcDir, 'app.ts')],
  outfile: path.join(distDir, 'app.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  sourcemap: false,
  logLevel: 'info',
});

const [canvasCss, pageCss] = await Promise.all([
  readFile(path.join(srcDir, 'canvas.css'), 'utf8'),
  readFile(path.join(srcDir, 'styles.css'), 'utf8'),
]);

await Promise.all([
  copyFile(path.join(srcDir, 'index.html'), path.join(distDir, 'index.html')),
  writeFile(path.join(distDir, 'styles.css'), `${canvasCss}\n${pageCss}`, 'utf8'),
]);

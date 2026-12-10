import { build, context } from 'esbuild';
import { readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const watch = process.argv.includes('--watch');

const inlineMinifiedCss = {
  name: 'inline-minified-css',
  setup(b) {
    b.onLoad({ filter: /\.css$/ }, async ({ path }) => {
      const raw = await readFile(path, 'utf8');
      const result = await build({
        stdin: { contents: raw, loader: 'css' },
        bundle: false,
        minify: true,
        write: false,
      });
      const code = result.outputFiles?.[0]?.text ?? raw;
      return { contents: `export default ${JSON.stringify(code.trim())};`, loader: 'js' };
    });
  },
};

const commonHost = {
  absWorkingDir: root,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  external: ['@deepseek-ai/*'],
  logLevel: 'warning',
};

const configs = [
  {
    ...commonHost,
    entryPoints: ['src/host/index.ts'],
    outfile: 'dist/index.js',
  },
  {
    ...commonHost,
    entryPoints: ['src/host/skill.ts'],
    outfile: 'dist/skill.js',
  },
  {
    absWorkingDir: root,
    entryPoints: ['src/client/entry.ts'],
    outfile: 'dist/client.js',
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    plugins: [inlineMinifiedCss],
    logLevel: 'warning',
  },
];

if (watch) {
  await rm(join(root, 'dist'), { recursive: true, force: true });
  const contexts = await Promise.all(configs.map((c) => context(c)));
  await Promise.all(contexts.map((c) => c.watch()));
  console.log('watching packages/dsh/src -> dist/');
} else {
  await rm(join(root, 'dist'), { recursive: true, force: true });
  await Promise.all(configs.map((c) => build(c)));
  console.log('built dist/index.js, dist/skill.js, dist/client.js');
}

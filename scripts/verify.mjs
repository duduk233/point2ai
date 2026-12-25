/**
 * Repository hygiene & release-readiness checks (zero external dependencies):
 * 1. Publishable package LICENSE files stay in sync with root LICENSE.
 * 2. Publishable package entrypoints (`main`, `exports`, `files`) exist after build.
 * 3. Publishable packages do not declare private workspace dependencies (`@point2ai/*`) at runtime.
 * 4. Source, docs, and config files contain no unresolved merge conflict markers,
 *    stray standalone `debugger` statements, or personal `/Users/` paths in Markdown docs.
 * 5. The extension's manifest and package versions match, since stores reject a repeated version.
 */
import { access, readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

const exists = async (targetPath) => {
  try {
    await access(targetPath);
    return true;
  } catch {
    return false;
  }
};

const rootLicense = await readFile(join(root, 'LICENSE'), 'utf8');
const rootPkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const workspaces = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : [];

for (const rel of workspaces) {
  const dir = join(root, rel);
  const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  if (pkg.private) continue;

  const pkgLicensePath = join(dir, 'LICENSE');
  if (!(await exists(pkgLicensePath))) {
    failures.push(`${rel}: missing LICENSE file`);
  } else {
    const pkgLicense = await readFile(pkgLicensePath, 'utf8');
    if (pkgLicense !== rootLicense) {
      failures.push(`${rel}/LICENSE differs from root LICENSE`);
    }
  }

  for (const depName of Object.keys(pkg.dependencies ?? {})) {
    if (depName.startsWith('@point2ai/')) {
      failures.push(`${rel}: runtime dependency "${depName}" must be bundled via devDependencies`);
    }
  }

  const filesPrefixes = (pkg.files ?? []).map((f) => f.replace(/^\.\//, '').replace(/\/$/, ''));
  const inFiles = (target) => {
    const clean = target.replace(/^\.\//, '');
    if (clean === 'package.json') return true;
    return filesPrefixes.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
  };

  const targets = new Set();
  if (typeof pkg.main === 'string') {
    targets.add(pkg.main);
    if (!inFiles(pkg.main)) {
      failures.push(`${rel}: main "${pkg.main}" is not covered by files whitelist`);
    }
  }
  if (pkg.exports && typeof pkg.exports === 'object') {
    for (const value of Object.values(pkg.exports)) {
      if (typeof value === 'string') {
        targets.add(value);
        if (!inFiles(value)) {
          failures.push(`${rel}: export "${value}" is not covered by files whitelist`);
        }
      }
    }
  }
  for (const entry of pkg.files ?? []) {
    targets.add(entry);
  }

  for (const target of targets) {
    if (!(await exists(join(dir, target)))) {
      failures.push(`${rel}: missing declared package asset "${target}" (did you run npm run build?)`);
    }
  }
}

const SCAN_EXT = /\.(?:ts|tsx|js|mjs|cjs|jsx|css|json|md|yml|yaml)$/;
const CODE_EXT = /\.(?:ts|tsx|js|mjs|cjs|jsx)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-test', '.build', '.git', 'release']);

async function checkFile(full) {
  const text = await readFile(full, 'utf8');
  const rel = full.slice(root.length + 1);
  if (/^(?:<{7}|={7}|>{7})(?:\s|$)/m.test(text)) {
    failures.push(`${rel}: contains unresolved merge conflict marker`);
  }
  if (CODE_EXT.test(rel) && /^\s*debugger\s*;?\s*$/m.test(text)) {
    failures.push(`${rel}: contains stray debugger statement`);
  }
  if (CODE_EXT.test(rel) && rel.startsWith('packages/') && /from\s+['"]\.\.\/\.\.\//.test(text)) {
    failures.push(
      `${rel}: contains cross-workspace relative import (import via workspace package name instead)`,
    );
  }
  if (rel.endsWith('.md') && text.includes('/Users/')) {
    failures.push(`${rel}: contains personal /Users/ local path`);
  }
}

async function scan(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await scan(full);
      continue;
    }
    if (!SCAN_EXT.test(entry.name)) continue;
    await checkFile(full);
  }
}

for (const rootFile of [
  'package.json',
  'README.md',
  'README.zh-CN.md',
  'CONTRIBUTING.md',
  'PRIVACY.md',
]) {
  const full = join(root, rootFile);
  if (await exists(full)) await checkFile(full);
}
if (await exists(join(root, '.github'))) await scan(join(root, '.github'));
if (await exists(join(root, 'integrations'))) await scan(join(root, 'integrations'));
if (await exists(join(root, 'docs'))) await scan(join(root, 'docs'));
await scan(join(root, 'packages'));
await scan(join(root, 'scripts'));

const extensionDir = join(root, 'packages/web-extension');
const [extensionPkg, extensionManifest] = await Promise.all(
  ['package.json', 'manifest.json'].map(async (file) =>
    JSON.parse(await readFile(join(extensionDir, file), 'utf8')),
  ),
);
if (extensionPkg.version !== extensionManifest.version) {
  failures.push(
    `packages/web-extension: manifest.json is ${extensionManifest.version} but package.json is ${extensionPkg.version}`,
  );
}

if (failures.length) {
  console.error('Verification failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log('verify: all repository and release-manifest checks passed.');

#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runCli } from './cli.js';

export * from './cli.js';

function checkDirectExecution(): boolean {
  if (typeof process.argv[1] !== 'string') return false;
  try {
    const argvPath = realpathSync(process.argv[1]);
    const selfPath = realpathSync(fileURLToPath(import.meta.url));
    return argvPath === selfPath;
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (checkDirectExecution()) {
  runCli(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) process.exitCode = code;
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`${message}\n`);
      process.exitCode = 1;
    });
}

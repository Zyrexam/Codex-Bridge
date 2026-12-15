#!/usr/bin/env node
import { run } from './cli.js';
import { errorMessage } from './errors.js';

run(process.argv.slice(2)).catch((error: unknown) => {
  console.error(`codex-bridge: ${errorMessage(error)}`);
  process.exitCode = 1;
});

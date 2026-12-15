import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isRecord } from './json.js';

function readVersion(): string {
  try {
    const raw: unknown = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
    return isRecord(raw) && typeof raw.version === 'string' ? raw.version : 'dev';
  } catch {
    return 'dev';
  }
}

export const VERSION = readVersion();

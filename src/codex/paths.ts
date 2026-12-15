import { homedir } from 'node:os';
import { join } from 'node:path';

export function codexHome(): string {
  return process.env.CODEX_HOME ?? join(homedir(), '.codex');
}

export function codexConfigPath(): string {
  return join(codexHome(), 'config.toml');
}

export function codexCatalogPath(): string {
  return join(codexHome(), 'codex-bridge-models.json');
}

export function codexLockPath(): string {
  return join(codexHome(), '.codex-bridge.lock');
}

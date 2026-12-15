import { randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function atomicWrite(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), `.bridge-${randomBytes(8).toString('hex')}`);
  try {
    const handle = openSync(temporary, 'w', 0o600);
    try {
      writeFileSync(handle, data);
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    renameSync(temporary, path);
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {
      void 0;
    }
    throw error;
  }
}

export async function withLock(path: string, action: () => Promise<void>): Promise<void> {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + 5 * 60_000;
  for (;;) {
    try {
      const handle = openSync(path, 'wx', 0o600);
      try {
        writeFileSync(handle, String(process.pid));
      } finally {
        closeSync(handle);
      }
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (lockIsStale(path)) {
        try {
          unlinkSync(path);
        } catch {
          void 0;
        }
        continue;
      }
      if (Date.now() > deadline) throw new Error(`timed out waiting for lock ${path}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  try {
    await action();
  } finally {
    try {
      unlinkSync(path);
    } catch {
      void 0;
    }
  }
}

function lockIsStale(path: string): boolean {
  try {
    const pid = Number(readFileSync(path, 'utf8'));
    if (!Number.isInteger(pid) || pid <= 0) return true;
    try {
      process.kill(pid, 0);
      return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ESRCH';
    }
  } catch {
    return true;
  }
}

export function localToken(settingsPath: string): string {
  const path = `${settingsPath}.token`;
  try {
    const token = readFileSync(path, 'utf8');
    if (token.length !== 64) throw new Error('invalid local token file');
    return token;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  try {
    const handle = openSync(path, 'wx', 0o600);
    try {
      writeFileSync(handle, token);
    } finally {
      closeSync(handle);
    }
    return token;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return localToken(settingsPath);
    throw error;
  }
}

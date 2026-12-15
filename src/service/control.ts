import { readFileSync } from 'node:fs';
import { isRecord } from '../json.js';
import { isValidListen } from '../settings.js';

export async function control(listen: string, token: string, settingsPath: string, method: string, endpoint: string): Promise<void> {
  const response = await fetch(`http://${listen}${endpoint}`, {
    method,
    headers: { 'X-Codex-Bridge-Token': token },
    redirect: 'manual',
    signal: AbortSignal.timeout(1000)
  });
  if (response.status >= 300) throw new Error(`bridge HTTP ${response.status}`);
  if (endpoint === '/health') {
    const body: unknown = await response.json();
    if (!isRecord(body) || body.service !== 'codex-bridge' || body.config !== settingsPath) {
      throw new Error('port belongs to another process or config');
    }
  }
}

export function runningAddress(settingsPath: string): string | null {
  try {
    const address = readFileSync(`${settingsPath}.running`, 'utf8');
    return isValidListen(address) ? address : null;
  } catch {
    return null;
  }
}

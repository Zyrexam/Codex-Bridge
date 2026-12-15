import { readFileSync } from 'node:fs';
import { codexConfigPath } from '../codex/paths.js';
import { codexSyncStatus } from '../codex/runtime.js';
import { errorMessage } from '../errors.js';
import { BridgeSettings, DEFAULT_LISTEN, loadSettings } from '../settings.js';
import { VERSION } from '../version.js';
import { control, runningAddress } from './control.js';

export async function printStatus(settingsPath: string): Promise<void> {
  console.log(`Version: ${VERSION}`);
  let settings: BridgeSettings | null = null;
  let settingsError: Error | null = null;
  try {
    settings = loadSettings(settingsPath);
  } catch (error) {
    settingsError = error instanceof Error ? error : new Error(errorMessage(error));
  }
  const running: BridgeSettings = settings === null ? { listen: DEFAULT_LISTEN, models: [] } : { ...settings };
  const address = runningAddress(settingsPath);
  if (address !== null) running.listen = address;
  let proxyError: unknown = null;
  try {
    const token = readFileSync(`${settingsPath}.token`, 'utf8');
    await control(running.listen, token, settingsPath, 'GET', '/health');
    console.log(`Running at http://${running.listen}`);
  } catch (error) {
    proxyError = error;
    console.log(`Stopped or unreachable at http://${running.listen}`);
  }
  console.log(`Config: ${settingsPath}`);
  if (settings === null) {
    console.log('Models: unavailable');
    console.log('Codex sync: could not verify');
    throw settingsError ?? new Error('invalid config');
  }
  console.log(`Models: ${settings.models.length} external`);
  try {
    const reason = await codexSyncStatus(settingsPath, settings);
    if (reason === '') {
      console.log('Codex sync: synced');
    } else {
      console.log('Codex sync: unsynced');
      console.log(`Reason: ${reason}`);
    }
  } catch (error) {
    console.log('Codex sync: could not verify');
    console.log(`Reason: ${errorMessage(error)}`);
  }
  console.log(`Codex config: ${codexConfigPath()}`);
  if (proxyError !== null) throw new Error(`proxy is not running or unreachable: ${errorMessage(proxyError)}`);
}

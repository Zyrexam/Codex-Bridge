import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { resolve } from 'node:path';
import { serveBridge } from '../gateway/server.js';
import { runtimeArgs } from '../runtime.js';
import { BridgeSettings, modelKey } from '../settings.js';
import { control, runningAddress } from './control.js';

export async function serve(settingsPath: string, settings: BridgeSettings, token: string): Promise<void> {
  await serveBridge(settingsPath, settings, token);
}

export async function start(settingsPath: string, settings: BridgeSettings, token: string, validateKeys = true): Promise<void> {
  const running = runningAddress(settingsPath);
  if (running !== null && running !== settings.listen) {
    let healthy = true;
    try {
      await control(running, token, settingsPath, 'GET', '/health');
    } catch {
      healthy = false;
    }
    if (healthy) throw new Error(`proxy is running at ${running}; run restart to change the listen address`);
  }
  let alreadyRunning = true;
  try {
    await control(settings.listen, token, settingsPath, 'GET', '/health');
  } catch {
    alreadyRunning = false;
  }
  if (alreadyRunning) {
    console.log(`Already running at http://${settings.listen}`);
    return;
  }
  if (validateKeys) for (const model of settings.models) modelKey(model);
  const log = openSync(`${settingsPath}.log`, 'a', 0o600);
  const child = spawn(process.execPath, [...runtimeArgs(resolve(process.argv[1] ?? '')), '--config', settingsPath, 'serve'], {
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true
  });
  closeSync(log);
  child.unref();
  let exited: string | null = null;
  child.on('exit', (code, signal) => {
    exited = code === null ? String(signal) : String(code);
  });
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      await control(settings.listen, token, settingsPath, 'GET', '/health');
      console.log(`Started at http://${settings.listen}; log: ${settingsPath}.log`);
      return;
    } catch {
      void 0;
    }
    if (exited !== null) throw new Error(`proxy exited (${exited}); see ${settingsPath}.log`);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`proxy is still starting; inspect ${settingsPath}.log and run status`);
}

export async function stop(settingsPath: string, settings: BridgeSettings, token: string): Promise<void> {
  await control(settings.listen, token, settingsPath, 'POST', '/stop');
  for (let attempt = 0; attempt < 120; attempt += 1) {
    let reachable = true;
    try {
      await control(settings.listen, token, settingsPath, 'GET', '/health');
    } catch {
      reachable = false;
    }
    if (!reachable && runningAddress(settingsPath) === null) {
      console.log('Stopped');
      return;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error('proxy has not stopped yet');
}

export async function restart(settingsPath: string, settings: BridgeSettings, token: string): Promise<void> {
  for (const model of settings.models) modelKey(model);
  const running: BridgeSettings = { ...settings, listen: runningAddress(settingsPath) ?? settings.listen };
  let healthy = true;
  try {
    await control(running.listen, token, settingsPath, 'GET', '/health');
  } catch {
    healthy = false;
  }
  if (healthy) await stop(settingsPath, running, token);
  await start(settingsPath, settings, token);
}

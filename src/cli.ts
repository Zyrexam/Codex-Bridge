import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { codexLockPath } from './codex/paths.js';
import { syncCodex, unsyncCodex } from './codex/configuration.js';
import { localToken, withLock } from './fsx.js';
import { DEFAULT_LISTEN, defaultSettingsPath, initSettings, loadSettings, modelKey } from './settings.js';
import { openBrowser } from './service/browser.js';
import { runningAddress } from './service/control.js';
import { editSettings } from './service/editor.js';
import { restart, serve, start, stop } from './service/lifecycle.js';
import { printStatus } from './service/status.js';
import { updateBridge } from './service/update.js';
import { VERSION } from './version.js';

const USAGE = `Usage: codex-bridge [--config FILE] init|edit|ui|sync|unsync|start|stop|restart|update|status|serve

init     Create an example config
edit     Create config if missing, then open $VISUAL / $EDITOR or a detected editor
ui       Start the proxy and open the local web interface
sync     Write Codex model settings and show how to reload them
unsync   Restore previous Codex provider settings
start    Start proxy in background
stop     Stop proxy gracefully
restart  Stop proxy gracefully, then start it with the current config
update   Install the latest release and restart the proxy
status   Show proxy health, model count, and Codex sync status
serve    Run in foreground (Ctrl-C stops)

Options:
  --config FILE  Config file (default: platform config directory)
  --force        With sync, restart the shared Codex server immediately
  --version      Print the build version
  -h, --help     Show this help`;

const COMMANDS = new Set(['init', 'edit', 'ui', 'sync', 'unsync', 'start', 'stop', 'restart', 'update', 'status', 'serve']);

export async function run(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      config: { type: 'string' },
      force: { type: 'boolean' },
      version: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }
    },
    allowPositionals: true
  });
  if (values.help === true) {
    console.log(USAGE);
    return;
  }
  if (values.version === true) {
    console.log(`codex-bridge ${VERSION}`);
    return;
  }
  const command = positionals[0];
  if (command === undefined) {
    console.log(USAGE);
    throw new Error('expected one command');
  }
  if (positionals.length > 1) throw new Error('expected one command');
  if (!COMMANDS.has(command)) {
    console.log(USAGE);
    throw new Error(`unknown command ${JSON.stringify(command)}`);
  }
  if (values.force === true && command !== 'sync') throw new Error('--force is only supported with sync');
  const settingsPath = resolve(values.config ?? defaultSettingsPath());

  if (command === 'init') {
    initSettings(settingsPath);
    return;
  }
  if (command === 'edit') {
    await editSettings(settingsPath);
    return;
  }
  if (command === 'unsync') {
    await withLock(codexLockPath(), async () => unsyncCodex());
    return;
  }
  if (command === 'status') {
    await printStatus(settingsPath);
    return;
  }
  if (command === 'stop') {
    let listen = DEFAULT_LISTEN;
    try {
      listen = loadSettings(settingsPath).listen;
    } catch {
      void 0;
    }
    listen = runningAddress(settingsPath) ?? listen;
    await stop(settingsPath, { listen, models: [] }, localToken(settingsPath));
    return;
  }

  if (command === 'ui' && !existsSync(settingsPath)) initSettings(settingsPath);
  const settings = loadSettings(settingsPath);
  if (command === 'sync') {
    await withLock(codexLockPath(), async () => syncCodex(settingsPath, settings, values.force === true));
    return;
  }
  if (command === 'update') {
    for (const model of settings.models) modelKey(model);
    await updateBridge(settingsPath);
    return;
  }

  const token = localToken(settingsPath);
  if (command === 'ui') {
    await withLock(`${settingsPath}.lock`, async () => start(settingsPath, settings, token, false));
    const url = `http://${settings.listen}/ui#${token}`;
    console.log(`codex-bridge UI: ${url}`);
    openBrowser(url);
    return;
  }
  if (command === 'serve') {
    await serve(settingsPath, settings, token);
    return;
  }
  if (command === 'start') {
    await withLock(`${settingsPath}.lock`, async () => start(settingsPath, settings, token));
    return;
  }
  await withLock(`${settingsPath}.lock`, async () => restart(settingsPath, settings, token));
}

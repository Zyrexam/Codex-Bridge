import { spawn } from 'node:child_process';

export async function updateBridge(settingsPath: string): Promise<void> {
  await run('npm', ['install', '-g', 'codex-bridge@latest'], process.platform === 'win32');
  await run(process.execPath, [process.argv[1] ?? '', '--config', settingsPath, 'restart'], false);
}

function run(command: string, args: string[], shell: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', shell, windowsHide: true });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

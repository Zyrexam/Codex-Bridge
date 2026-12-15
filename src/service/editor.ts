import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { errorMessage } from '../errors.js';
import { initSettings } from '../settings.js';

interface EditorCommand {
  command: string;
  args: string[];
  shell: boolean;
}

export async function editSettings(path: string): Promise<void> {
  if (!existsSync(path)) {
    try {
      initSettings(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  try {
    const editor = editorCommand(path);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(editor.command, editor.args, { stdio: 'inherit', shell: editor.shell });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`editor exited with code ${code}`));
      });
    });
  } catch (error) {
    throw new Error(`editor failed: ${errorMessage(error)}\nConfig file: ${path}\nEdit this file manually, or set VISUAL/EDITOR to an installed editor such as micro`);
  }
}

function editorCommand(path: string): EditorCommand {
  const chosen = process.env.VISUAL ?? process.env.EDITOR;
  if (chosen !== undefined && chosen !== '') {
    if (process.platform === 'win32') return { command: chosen, args: [`"${path}"`], shell: true };
    return { command: 'sh', args: ['-c', 'exec ${VISUAL:-$EDITOR} "$1"', 'sh', path], shell: false };
  }
  const candidates = ['micro', 'nano', 'mcedit', 'joe', 'nvim', 'vim', 'editor', 'vi'];
  if (process.platform === 'win32') candidates.push('notepad');
  for (const candidate of candidates) {
    if (!findOnPath(candidate)) continue;
    if (process.platform === 'win32') return { command: candidate, args: [`"${path}"`], shell: true };
    return { command: candidate, args: [path], shell: false };
  }
  throw new Error('no terminal editor found on PATH');
}

function findOnPath(name: string): boolean {
  const extensions = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    for (const extension of extensions) {
      if (existsSync(join(directory, name + extension))) return true;
    }
  }
  return false;
}

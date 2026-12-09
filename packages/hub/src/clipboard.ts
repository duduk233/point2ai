import { execFile } from 'node:child_process';

export interface ClipboardOptions {
  disabled?: boolean;
  timeoutMs?: number;
}

function runClipboardCommand(
  command: string,
  args: string[],
  text: string,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const child = execFile(command, args, { timeout: timeoutMs }, (err) => {
        resolve(!err);
      });
      child.stdin?.on('error', () => {
        // ignore broken pipe on headless environments
      });
      child.stdin?.end(text, 'utf8');
    } catch {
      resolve(false);
    }
  });
}

export async function copyToClipboard(
  text: string,
  options: ClipboardOptions = {},
): Promise<boolean> {
  if (options.disabled || process.env.POINT2AI_NO_CLIPBOARD === '1') {
    return false;
  }

  const timeoutMs = options.timeoutMs ?? 2000;

  switch (process.platform) {
    case 'darwin':
      return runClipboardCommand('pbcopy', [], text, timeoutMs);
    case 'linux': {
      if (await runClipboardCommand('wl-copy', [], text, timeoutMs)) {
        return true;
      }
      if (await runClipboardCommand('xclip', ['-selection', 'clipboard'], text, timeoutMs)) {
        return true;
      }
      return runClipboardCommand('xsel', ['--clipboard', '--input'], text, timeoutMs);
    }
    case 'win32':
      return runClipboardCommand('clip', [], text, timeoutMs);
    default:
      return false;
  }
}

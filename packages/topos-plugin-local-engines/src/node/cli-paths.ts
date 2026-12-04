import path from 'node:path';
import { CHATGPT_CODEX_DIRECTORY } from '../codex-program.js';

const value = (env: Readonly<Record<string, string>>, name: string) =>
  Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];

/**
 * 本插件的 CLI 专有的安装目录，排在平台通用落点（`locateUserCommand`）之后。通用的包管理器、
 * 版本管理器与 Homebrew 目录由平台统一维护，这里只留 Codex 独立安装器与 ChatGPT 桌面版随包
 * 分发的那几处。
 */
export function cliInstallDirectories(
  command: string,
  env: Readonly<Record<string, string>>,
): string[] {
  const paths = process.platform === 'win32' ? path.win32 : path.posix;
  if (paths.parse(command).name.toLowerCase() !== 'codex') {
    return [];
  }
  const dirs: string[] = [];
  const add = (root: string | undefined, ...parts: string[]) => {
    if (root && paths.isAbsolute(root)) {
      dirs.push(paths.join(root, ...parts));
    }
  };
  add(value(env, 'CODEX_INSTALL_DIR'));
  if (process.platform === 'win32') {
    add(value(env, 'LOCALAPPDATA'), 'Programs', 'OpenAI', 'Codex', 'bin');
  } else if (process.platform === 'darwin') {
    // ChatGPT 桌面版随包分发 Codex；GUI 启动的宿主 PATH 通常看不到应用包内目录。
    dirs.push('/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin');
    dirs.push('/Applications/ChatGPT.app/Contents/Resources');
    dirs.push(CHATGPT_CODEX_DIRECTORY);
  }
  return dirs;
}

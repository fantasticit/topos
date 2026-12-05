/**
 * 清空资料目录：把浏览器留在里面的东西全部删掉，目录本身留着，下一次启动等同于全新的资料。
 *
 * 这是本包唯一一处递归删除，所以动手之前先过三道检查，任何一道不过就什么都不删：
 * - 目标必须在插件自己的数据目录之下（不能是数据目录本身，也不能是它外面的任何位置）。
 *   两条路径都由调用方从插件运行时给的数据目录推出，这里不接受来自用户输入的路径。
 * - 按真实路径再比一次：资料目录若是指向别处的符号链接，同样拒绝。
 * - 不能还有浏览器进程在用这份资料目录（按 `--user-data-dir` 匹配）。调用方已经关过浏览器
 *   并等过它退出，这里只是不信任那一步的结果。
 *
 * 目录里的符号链接只删链接本身，不跟进去。
 *
 * **Windows 未验证**：那里查不到进程（`ps` 不存在，按没有进程处理），文件被占用时删除会失败。
 */
import { readdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { listProfileProcesses } from './process-exit.js';

export interface WipeProfileInput {
  readonly profileDir: string;
  /** 插件自己的数据目录；资料目录必须在它之下。 */
  readonly dataDir: string;
  readonly list?: (profileDir: string) => Promise<readonly number[]>;
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** 目录不存在时没有真实路径。 */
async function realPathOf(dir: string): Promise<string | undefined> {
  try {
    return await realpath(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}

export async function wipeProfile(input: WipeProfileInput): Promise<void> {
  const profileDir = path.resolve(input.profileDir);
  if (!isInside(path.resolve(input.dataDir), profileDir)) {
    throw new Error('profile directory is outside the plugin data directory');
  }
  const [realData, realProfile] = await Promise.all([
    realPathOf(input.dataDir),
    realPathOf(profileDir),
  ]);
  if (realData === undefined || realProfile === undefined) {
    // 从没启动过浏览器：没有可清的东西。
    return;
  }
  if (!isInside(realData, realProfile)) {
    throw new Error('profile directory resolves outside the plugin data directory');
  }
  if ((await (input.list ?? listProfileProcesses)(input.profileDir)).length > 0) {
    throw new Error('profile directory is still in use by a browser process');
  }
  for (const entry of await readdir(profileDir)) {
    await rm(path.join(profileDir, entry), { recursive: true, force: true, maxRetries: 3 });
  }
}

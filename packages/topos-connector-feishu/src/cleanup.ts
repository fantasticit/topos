import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { larkDirectory } from './client.js';
import { installedLark } from './install.js';
import { runLark } from './process.js';

/** 通过官方命令清理此独立应用引用的凭据，不直接猜测平台密钥目录。 */
export async function clearLarkProfile(root: string, profile: string): Promise<void> {
  const directory = larkDirectory(root, profile);
  let config: { apps?: unknown[] };
  try {
    config = JSON.parse(await readFile(join(directory, 'config.json'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return;
    }
    throw new Error('飞书本地授权记录读取失败，请重试清理。');
  }
  if (config.apps?.length) {
    await runLark(['config', 'remove'], {
      binary: installedLark(root),
      directory,
      timeout: 30_000,
    });
  }
  await rm(directory, { recursive: true, force: true });
}

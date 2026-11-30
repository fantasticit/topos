import { chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

// 预编译组件的安装脚本不会修复 Unix helper 权限；安装和构建共用此定向准备步骤。
if (process.platform !== 'win32') {
  const root = path.dirname(createRequire(import.meta.url).resolve('node-pty/package.json'));
  for (const folder of [
    'build/Release',
    'build/Debug',
    `prebuilds/${process.platform}-${process.arch}`,
  ]) {
    try {
      await chmod(path.join(root, folder, 'spawn-helper'), 0o755);
    } catch (error) {
      // 原生组件只会使用其中一种布局；不存在的候选不是安装错误。
      if (error.code !== 'ENOENT') {
        throw error;
      }
    }
  }
}

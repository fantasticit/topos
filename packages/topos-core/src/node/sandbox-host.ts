/**
 * `SandboxHost` 的 Node 实现：把「这台机器长什么样」的事实喂给沙箱后端。
 *
 * 与本层其余适配器同规矩——**只做最薄的转接，不含任何判定**。
 * 「darwin 上该用 Seatbelt」这类判断属于后端自己（`exec/backends/`），
 * 放到适配层就等于把安全逻辑藏进最不该藏的地方。
 */
import fs from 'node:fs';
import os from 'node:os';

import type { SandboxHost } from '../exec/sandbox.js';

/**
 * 临时区必须给**已解析**的真实路径：macOS 上 `/tmp` 是指向 `/private/tmp` 的软链，
 * 而 Seatbelt 按真实路径匹配——给它 `/tmp` 等于给了一条根本不会命中的规则。
 */
function realTempDirs(): readonly string[] {
  const resolved = new Set<string>();
  for (const candidate of [os.tmpdir(), '/tmp']) {
    try {
      resolved.add(fs.realpathSync.native(candidate));
    } catch {
      // 该临时区不存在（容器里很常见）：少放行一个目录是安全侧的失败，跳过即可。
    }
  }
  return [...resolved];
}

export function createNodeSandboxHost(): SandboxHost {
  const tempDirs = realTempDirs();
  return Object.freeze({
    platform: process.platform,
    tempDirs,
    isExecutable(file: string): boolean {
      try {
        fs.accessSync(file, fs.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    },
  });
}

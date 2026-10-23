/**
 * 产线代码只认 core 的**公开面**。
 *
 * 用例的夹具与真实本地接缝工厂走 `@topos/core/testing`（仓内契约，不对第三方承诺稳定）。
 * **`src/` 一个字节都不许用它**——用了就等于把测试专用面带进了产物，而发布出去的 core
 * 并不保证这条出口的形状。
 *
 * 顺带钉住第二件事：本包发布时只依赖 core 与通用插件 Node API，Node 内置模块
 * 必须逐项显式列出。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(process.cwd(), 'src');

/** `src/surface/` 是浏览器里的隔离界面，另有一张清单（见下）；运行时那一半不许引它的依赖。 */
async function sources(root: string = srcDir): Promise<readonly string[]> {
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (root === srcDir && full === path.join(srcDir, 'surface')) {
          continue;
        }
        await walk(full);
      } else if (/\.tsx?$/u.test(entry.name)) {
        found.push(await readFile(full, 'utf8'));
      }
    }
  };
  await walk(root);
  return found;
}

describe('产线代码的 import 面', () => {
  it('浏览器安全根入口不反向引用 Node 命令实现', async () => {
    const entry = await readFile(path.join(srcDir, 'index.ts'), 'utf8');
    expect(entry).not.toContain("'./node/");
  });

  it('src/ 一处都不用 core 的测试面', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((text) => text.includes("from '@topos/core/testing"))).toEqual([]);
  });

  it('非相对 import 只有 core 公开入口与插件公共协议——不悄悄长出第三方依赖', async () => {
    const specifiers = (await sources()).flatMap((text) =>
      [...text.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? ''),
    );
    const external = [...new Set(specifiers.filter((name) => !name.startsWith('.')))];

    expect(external.sort()).toEqual([
      '@topos/core',
      '@topos/core/extension',
      '@topos/core/plugin-control',
      '@topos/core/protocol',
      '@topos/core/tool-guard',
      // 命名空间事件类型的唯一生成出口（G1 / U1）。
      '@topos/plugin-contract',
      '@topos/plugin-node-api',
      // 仅 Node 控制面用流式 SHA-256 校验磁盘源文件与不可变快照，避免大文件整份入内存。
      'node:crypto',
      'node:fs',
      'node:fs/promises',
      'node:path',
      'node:url',
    ]);
  });

  it('「我的文件」隔离界面只引浏览器侧的平台包与界面库，不碰 Node 与宿主', async () => {
    const specifiers = (await sources(path.join(srcDir, 'surface'))).flatMap((text) =>
      [...text.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? ''),
    );
    const external = [...new Set(specifiers.filter((name) => !name.startsWith('.')))];

    expect(
      external.filter(
        (name) =>
          !/^(?:@topos\/ui\/|antd|react|@phosphor-icons\/react$|@topos\/plugin-ui-api$)/u.test(
            name,
          ),
      ),
    ).toEqual([]);
  });
});

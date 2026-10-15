/**
 * 产线代码只认 core 的**公开面**。
 *
 * 用例可以走 `@core/...`（那条别名直通 core 的包内路径，理由写在 `vitest.config.ts`
 * 上：真存储、真日志、真总线才立得住，而 core 刻意不把这些工厂放在公开面上）。
 * **`src/` 一个字节都不许用它**——用了就等于本包把 core 的内部结构当成了契约，
 * 此后 core 那边连挪一个文件都是破坏性变更，而且**发布出去根本跑不起来**：
 * `@core` 只存在于测试解析器里，产物里没有这条别名。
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

  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter((text) => text.includes("from '@core"))).toEqual([]);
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

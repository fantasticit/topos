/**
 * 产线代码只认 core 的**公开面**。
 *
 * 用例可以走 `@core/...`（那条别名直通 core 的包内路径，理由写在 `vitest.config.ts`
 * 上：真存储、真日志、真总线才立得住，而 core 刻意不把这些工厂放在公开面上）。
 * **`src/` 一个字节都不许用它**——用了就等于本包把 core 的内部结构当成了契约，
 * 此后 core 那边连挪一个文件都是破坏性变更，而且**发布出去根本跑不起来**：
 * `@core` 只存在于测试解析器里，产物里没有这条别名。
 *
 * Node 与浏览器入口分别审计，UI 依赖不得反向进入运行时实现。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(process.cwd(), 'src');

async function sources(): Promise<readonly { file: string; text: string }[]> {
  const found: { file: string; text: string }[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (/\.tsx?$/.test(entry.name)) {
        found.push({ file: path.relative(srcDir, full), text: await readFile(full, 'utf8') });
      }
    }
  };
  await walk(srcDir);
  return found;
}

describe('产线代码的 import 面', () => {
  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(20);
    expect(files.filter(({ text }) => text.includes("from '@core"))).toEqual([]);
  });

  it('Node 实现只使用 core 公开入口和 Node 标准库，UI SDK 仅用于纯呈现声明', async () => {
    const specifiers = (await sources())
      .filter(({ file }) => !file.startsWith('ui/'))
      .flatMap(({ text }) =>
        [...text.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? ''),
      );
    const external = [...new Set(specifiers.filter((name) => !name.startsWith('.')))];

    expect(external.sort()).toEqual([
      '@topos/core',
      '@topos/core/extension',
      '@topos/core/protocol',
      '@topos/core/tool-guard',
      'node:fs',
      'node:fs/promises',
      'node:path',
      'node:url',
    ]);
  });
  it('浏览器实现不导入 Node 标准库或宿主内部', async () => {
    const imports = (await sources())
      .filter(({ file }) => file.startsWith('ui/'))
      .flatMap(({ text }) =>
        [...text.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? ''),
      );
    expect(imports.length).toBeGreaterThan(0);
    expect(
      imports.filter(
        (name) =>
          name.startsWith('node:') ||
          name.startsWith('@topos/host') ||
          name.startsWith('@topos/cli') ||
          name.startsWith('@topos/app'),
      ),
    ).toEqual([]);
  });
});

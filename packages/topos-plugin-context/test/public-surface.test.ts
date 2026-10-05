/**
 * 产线代码只认 core 的**公开面**。
 *
 * 用例可以走 `@core/...`（那条别名直通 core 的包内路径，理由写在 `vitest.config.ts`
 * 上：真存储、真日志、真总线才立得住，而 core 刻意不把这些工厂放在公开面上）。
 * **`src/` 一个字节都不许用它**——用了就等于本包把 core 的内部结构当成了契约，
 * 此后 core 那边连挪一个文件都是破坏性变更，而且**发布出去根本跑不起来**：
 * `@core` 只存在于测试解析器里，产物里没有这条别名。
 *
 * 顺带钉住第二件事：本包发布时只依赖 `@topos/core` 一个包。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(process.cwd(), 'src');

async function sources(): Promise<readonly string[]> {
  const names = (await readdir(srcDir)).filter((name) => name.endsWith('.ts'));
  return Promise.all(names.map((name) => readFile(path.join(srcDir, name), 'utf8')));
}

describe('产线代码的 import 面', () => {
  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((text) => text.includes("from '@core"))).toEqual([]);
  });

  it('非相对 import 仅使用登记的 core 公开入口与 Node 内置模块', async () => {
    const specifiers = (await sources()).flatMap((text) =>
      [...text.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? ''),
    );
    const external = [...new Set(specifiers.filter((name) => !name.startsWith('.')))];

    expect(external.sort()).toEqual([
      '@topos/core',
      '@topos/core/extension',
      '@topos/core/observability',
      '@topos/core/plugin-control',
      '@topos/core/thinking',
      '@topos/core/tool-guard',
      '@topos/plugin-node-api',
      'node:crypto',
      'node:path',
      'node:url',
    ]);
  });
});

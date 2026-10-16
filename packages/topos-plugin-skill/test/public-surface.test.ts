/**
 * 产线代码只认 core 的**公开面**。
 *
 * 用例需要的夹具与真实本地接缝工厂走 `@topos/core/testing`（仓内测试专用出口，
 * 不对第三方承诺稳定）。**`src/` 一个字节都不许引它**，也不许用测试解析器里的
 * core 包内路径别名——用了就等于本包把 core 的内部结构或测试夹具当成了契约，
 * 而且**发布出去根本跑不起来**：这两条别名只存在于测试解析器里，产物里没有。
 *
 * 顺带钉住第二件事：本包的 Node 运行时只依赖 core、技能资产包与统一插件注册 API。
 * `src/surface/` 是浏览器入口，依赖 React、UI API 与组件库；它由独立 Vite 产物封装，
 * 不进入 Node 运行时这把尺子，但仍受上面那两条全树扫描约束。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const srcDir = path.join(process.cwd(), 'src');

interface SourceFile {
  readonly file: string;
  readonly text: string;
}

async function sources(): Promise<readonly SourceFile[]> {
  const found: SourceFile[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        found.push({ file: full, text: await readFile(full, 'utf8') });
      }
    }
  };
  await walk(srcDir);
  return found;
}

describe('产线代码的 import 面', () => {
  it('src/ 一处都不用测试专用的 @core 别名', async () => {
    const files = await sources();
    // 防空头支票：真的扫到了文件，否则下面那条恒真。
    expect(files.length).toBeGreaterThan(8);
    expect(files.filter(({ text }) => text.includes("from '@core"))).toEqual([]);
  });

  it('src/ 一处都不引 @topos/core/testing', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(8);
    expect(files.filter(({ text }) => text.includes('@topos/core/testing'))).toEqual([]);
  });

  it('非相对 import 只有 core 与插件 API 的公开入口及 node 内置——不长出第三方依赖', async () => {
    const specifiers = (await sources())
      .filter(({ file }) => !file.includes(`${path.sep}surface${path.sep}`))
      .flatMap(({ text }) =>
        [...text.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1] ?? ''),
      );
    const external = [...new Set(specifiers.filter((name) => !name.startsWith('.')))];

    expect(external.sort()).toEqual([
      '@topos/core',
      '@topos/core/extension',
      '@topos/core/plugin-control',
      '@topos/core/tool-guard',
      '@topos/plugin-node-api',
      'node:child_process',
      'node:crypto',
      'node:fs',
      'node:fs/promises',
      'node:module',
      'node:os',
      'node:path',
      'node:stream',
      'node:stream/promises',
      'node:url',
      'node:util',
      'node:zlib',
    ]);
  });
});

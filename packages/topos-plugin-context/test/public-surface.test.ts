/**
 * 产线代码只认 core 的**公开面**。
 *
 * 用例所需的夹具与真实接缝工厂走 `@topos/core/testing`（仓内契约、不对外承诺）。
 * **`src/` 一个字节都不许引它**——用了就等于把测试专用面带进了产物，
 * 而发布出去的包不该依赖它。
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
  it('src/ 一处都不引 core 的测试专用面', async () => {
    const files = await sources();
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((text) => text.includes('@topos/core/testing'))).toEqual([]);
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

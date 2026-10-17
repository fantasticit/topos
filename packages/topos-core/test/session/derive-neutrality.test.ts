import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const deriveSource = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/session/derive.ts',
);

describe('投影引擎的中立性', () => {
  it('不认识任何压缩摘要文案，也不反向依赖任何插件包', async () => {
    // 压缩摘要的包裹文字由 plugin-context 的投影规则从事件里取；引擎只按注册表分派。
    // 包裹文字若被搬回引擎，模型可见内容就不再能从日志重建。
    const derive = await readFile(deriveSource, 'utf8');

    expect(derive).not.toContain('[以下是此前对话的摘要');
    expect(derive).not.toMatch(/from '@topos\/plugin-/u);
  });
});

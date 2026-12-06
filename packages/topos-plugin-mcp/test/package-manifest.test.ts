import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { expect, it } from 'vitest';

it('运行期装配的外部工具对会话工具访问开放：不声明的话，由别的插件执行的会话里用不到它们', async () => {
  const manifest = JSON.parse(await readFile(path.join(process.cwd(), 'package.json'), 'utf8'))
    .toposPlugin as {
    readonly protocol: string;
    readonly declares: { readonly runToolSessionAccess?: unknown };
  };

  expect(manifest.declares.runToolSessionAccess).toBe(true);
  // 运行期工具的会话开放自协议 1.19 起才认。
  const [major, minor] = manifest.protocol.split('.').map(Number);
  expect(major === 1 && minor! >= 19).toBe(true);
});

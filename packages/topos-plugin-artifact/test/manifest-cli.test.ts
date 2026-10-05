import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('产物插件命令声明', () => {
  it('以协议 1.1 声明 artifact 与 library', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(process.cwd(), 'package.json'), 'utf8'),
    ) as {
      readonly toposPlugin: {
        readonly protocol: string;
        readonly declares: { readonly cliCommands?: readonly unknown[] };
      };
    };

    expect(manifest.toposPlugin.protocol).toBe('1.1');
    expect(manifest.toposPlugin.declares.cliCommands).toEqual([
      { id: 'artifact', title: expect.any(String), description: expect.any(String) },
      { id: 'library', title: expect.any(String), description: expect.any(String) },
    ]);
  });
});

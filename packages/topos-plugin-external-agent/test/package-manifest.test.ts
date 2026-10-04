import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('外部 Agent 插件清单', () => {
  it('声明由插件拥有的顶层命令', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly protocol: string;
      readonly declares: { readonly cliCommands?: readonly unknown[] };
    };

    expect(manifest.protocol).toBe('1.1');
    expect(manifest.declares.cliCommands).toEqual([
      {
        id: 'external-agent',
        title: '外部 Agent',
        description: '配置外部 Agent，并检查、审阅或管理其任务。',
      },
    ]);
  });
});

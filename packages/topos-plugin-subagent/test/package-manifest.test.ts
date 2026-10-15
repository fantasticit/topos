import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('子代理插件清单', () => {
  it('三件工具都声明完整展示 descriptor', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly tools: readonly {
          readonly id: string;
          readonly title?: string;
          readonly icon?: unknown;
          readonly presentation?: unknown;
        }[];
      };
    };

    expect(
      manifest.declares.tools.map((tool) => ({
        id: tool.id,
        complete:
          tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
      })),
    ).toEqual([
      { id: 'subagent_start', complete: true },
      { id: 'subagent_wait', complete: true },
      { id: 'subagent_experts', complete: true },
    ]);
  });
});

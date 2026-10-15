import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('工作项插件清单', () => {
  it('四件工具都声明完整展示 descriptor', async () => {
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
      { id: 'work_create', complete: true },
      { id: 'work_update', complete: true },
      { id: 'work_query', complete: true },
      { id: 'work_waive', complete: true },
    ]);
  });
});

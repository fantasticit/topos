import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('上下文插件清单', () => {
  it('blob_read 声明完整展示 descriptor', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly tools: readonly {
          readonly id: string;
          readonly title?: string;
          readonly icon?: unknown;
          readonly presentation?: unknown;
        }[];
        readonly controls: readonly string[];
        readonly runs: readonly { readonly id: string }[];
      };
    };

    expect(
      manifest.declares.tools.map((tool) => ({
        id: tool.id,
        complete:
          tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
      })),
    ).toEqual([{ id: 'blob_read', complete: true }]);
    expect(manifest.declares.controls).toEqual(['context.usage']);
    expect(manifest.declares.runs).toEqual([{ id: 'context-runtime' }]);
  });
});

import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('产物插件清单', () => {
  it('四件工具都声明完整展示 descriptor', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly runs: readonly { readonly id: string }[];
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
      { id: 'artifact_draft', complete: true },
      { id: 'artifact_publish', complete: true },
      { id: 'artifact_search', complete: true },
      { id: 'artifact_read', complete: true },
    ]);
    expect(manifest.declares.runs).toEqual([{ id: 'artifact-runtime' }]);
  });
});

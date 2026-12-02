import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  COMPACTION_FINISHED_EVENT,
  COMPACTION_STARTED_EVENT,
  COMPACTION_SUMMARY_EVENT,
  CONTEXT_PLUGIN_ID,
} from '@/events';
import { CONTEXT_USAGE_SURFACE } from '@/usage-method';

describe('上下文插件清单', () => {
  it('blob_read 声明完整展示 descriptor', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const pkg = JSON.parse(text) as { readonly name: string };
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly tools: readonly {
          readonly id: string;
          readonly title?: string;
          readonly icon?: unknown;
          readonly presentation?: unknown;
        }[];
        readonly controls: readonly string[];
        readonly events: readonly { readonly id: string }[];
        readonly surfaces: readonly Record<string, unknown>[];
        readonly runs: readonly { readonly id: string }[];
      };
    };

    expect(
      manifest.declares.tools.map((tool) => ({
        id: tool.id,
        complete:
          tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
      })),
    ).toEqual([
      { id: 'blob_read', complete: true },
      { id: 'context_search', complete: true },
    ]);
    expect(manifest.declares.controls).toEqual(['context.usage']);
    expect(manifest.declares.runs).toEqual([{ id: 'context-runtime' }]);
    // 事件类型只由 `pluginEventType` 生成；清单里的字面量必须与它逐字一致。
    expect(pkg.name).toBe(CONTEXT_PLUGIN_ID);
    expect(manifest.declares.surfaces).toEqual([
      {
        id: CONTEXT_USAGE_SURFACE.id,
        title: CONTEXT_USAGE_SURFACE.title,
        icon: CONTEXT_USAGE_SURFACE.icon,
        composerTrigger: CONTEXT_USAGE_SURFACE.composerTrigger,
        slot: 'composer-addon',
        layout: 'popover',
        entry: 'dist/surface-app/composer/index.html',
        lifecycle: 'runtime',
      },
    ]);
    expect(manifest.declares.events.map((event) => event.id)).toEqual([
      COMPACTION_SUMMARY_EVENT,
      COMPACTION_STARTED_EVENT,
      COMPACTION_FINISHED_EVENT,
    ]);
  });
});

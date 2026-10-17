import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import { describe, expect, it } from 'vitest';

import { agentProductProviderOf } from '@/surface/AgentProductIcon.js';

describe('团队插件清单', () => {
  it('五件工具都声明完整展示 descriptor', async () => {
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
      { id: 'blackboard_write', complete: true },
      { id: 'blackboard_read', complete: true },
      { id: 'team_start', complete: true },
      { id: 'team_create', complete: true },
      { id: 'expert_create', complete: true },
    ]);
  });

  it('为成员运行时的产品种子声明品牌图标，且清单整份通过契约解析', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = parseToposPluginManifest(text);
    const declared = (manifest.declares.brandIcons ?? []).map(({ id }) => id);

    expect(declared).toEqual(['claude', 'codex', 'gemini']);
    // 声明与界面自己画得出标志的那几家是同一份名单。
    expect(declared.every((id) => agentProductProviderOf(id) === id)).toBe(true);
    expect(manifest.declares.brandIcons?.find(({ id }) => id === 'codex')?.darkSrc).toBeDefined();
  });
});

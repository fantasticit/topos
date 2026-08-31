import { describe, expect, it } from 'vitest';

import { foldStats, totalOf } from '@topos/core/observability';
import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { SKILL_BUILTIN_PLUGIN } from '@/builtin-plugin';
async function fold(records: Parameters<typeof foldStats>[0]) {
  const registry = createKernelPluginRegistry();
  await activateKernelPluginDefinition(registry, SKILL_BUILTIN_PLUGIN, { provenance: 'builtin' });
  try {
    return foldStats(records, { plugins: registry.diagnostics });
  } finally {
    registry.dispose();
  }
}

import { createSkillTool } from '@/tool';

import { assistantMessage, log, toolCall } from '@/../test/support/log-fixture';

const skillTool = createSkillTool({
  skills: { list: () => Promise.resolve([]), load: () => Promise.resolve(null) },
});

describe('技能统计与工具名', async () => {
  it('「已探索」是不同技能名的个数，「调用总数」是次数之和', async () => {
    const stats = await fold(
      log(
        assistantMessage({
          toolCalls: [
            toolCall('c1', skillTool.name, { name: 'brainstorming' }),
            toolCall('c2', skillTool.name, { name: 'brainstorming' }),
            toolCall('c3', skillTool.name, { name: 'dataviz' }),
            toolCall('c4', skillTool.name, { input: '不是合法入参' }),
          ],
        }),
      ),
    );

    expect(stats.plugins['@topos/plugin-skill']!.invocations!).toEqual({
      brainstorming: 2,
      dataviz: 1,
    });
    expect(Object.keys(stats.plugins['@topos/plugin-skill']!.invocations!)).toHaveLength(2);
    expect(totalOf(stats.plugins['@topos/plugin-skill']!.invocations!)).toBe(3);
    // 入参认不出技能名的那次仍然计进工具排行——它确实调用过。
    expect(stats.tools).toEqual({ [skillTool.name]: 4 });
  });

  /**
   * **反向那一半**：换个名字调，技能栏必须是空的。
   *
   * 少了它，把 `stats.ts` 里的判定改成"任何工具都往技能栏记一笔"照样全绿。
   */
  it('别的工具不往技能栏记账', async () => {
    const stats = await fold(
      log(assistantMessage({ toolCalls: [toolCall('c1', 'Bash', { name: 'brainstorming' })] })),
    );

    expect(stats.plugins['@topos/plugin-skill']!.invocations!).toEqual({});
  });
});

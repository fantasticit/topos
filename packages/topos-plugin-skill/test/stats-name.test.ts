/**
 * **技能统计表认的名字，就是 `Skill` 工具自报的那一个。**
 *
 * 这一条从 core 的 `test/observability/stats.test.ts` 整条搬来，判据一个字没改。
 * 搬的原因是方向问题：`createSkillTool` 随技能去了本包，而 **core 不许依赖插件**。
 *
 * 守的是 `observability/stats.ts` 里那处**刻意的重复**——它自己写了一份
 * `const SKILL_TOOL_NAME = 'Skill'`，理由是本模块不该为了读一个名字去依赖工具层
 * （那条依赖会把整个工具层拖进 `@topos/core/observability` 这个要求零运行时依赖的
 * 窄入口）。刻意的重复要有人盯着：工具哪天改了名，统计里的「技能」一栏会**悄悄
 * 变成空的**，而调用照样计进工具排行，没有任何一处报错。
 *
 * 因此断言里的名字取自 `createSkillTool(...).name`，不是字面量 `'Skill'`——
 * 写字面量的话两边一起抄，这条用例就永远绿。
 */
import { describe, expect, it } from 'vitest';

import { foldStats, totalOf } from '@core/observability/stats';

import { createSkillTool } from '@/tool';

import { assistantMessage, log, toolCall } from './support/log-fixture';

const skillTool = createSkillTool({
  skills: { list: () => Promise.resolve([]), load: () => Promise.resolve(null) },
});

describe('技能统计与工具名', () => {
  it('「已探索」是不同技能名的个数，「调用总数」是次数之和', () => {
    const stats = foldStats(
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

    expect(stats.skills).toEqual({ brainstorming: 2, dataviz: 1 });
    expect(Object.keys(stats.skills)).toHaveLength(2);
    expect(totalOf(stats.skills)).toBe(3);
    // 入参认不出技能名的那次仍然计进工具排行——它确实调用过。
    expect(stats.tools).toEqual({ [skillTool.name]: 4 });
  });

  /**
   * **反向那一半**：换个名字调，技能栏必须是空的。
   *
   * 少了它，把 `stats.ts` 里的判定改成"任何工具都往技能栏记一笔"照样全绿。
   */
  it('别的工具不往技能栏记账', () => {
    const stats = foldStats(
      log(assistantMessage({ toolCalls: [toolCall('c1', 'Bash', { name: 'brainstorming' })] })),
    );

    expect(stats.skills).toEqual({});
  });
});

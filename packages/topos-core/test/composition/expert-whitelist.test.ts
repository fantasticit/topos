/**
 * **专家白名单必须真的裁掉工具。**
 *
 * `childAgentConfig` 写的是 `base.tools?.filter(...)`——而宿主**不传 `tools`**
 * （它用缺省工具面），于是 `base.tools` 是 `undefined`，`?.` 直接短路：
 * **一条都没裁**。旁边那句注释写着「白名单而不是黑名单：新增一个工具时，
 * 黑名单制的专家会悄悄获得它」，而现在的实现连黑名单都不如——它什么都不是。
 *
 * 实测（宿主帧埋点）：`researcher` 声明的是 `["Skill","Read","Glob","Grep","Bash"]`，
 * 它拿到的是全套 17 个工具，包括 `subagent_start` 和 `Write`。沙箱模式仍按专家来
 * （`read-only`），所以写盘被挡住了；但"只读调研员"能派子代理、能调它白名单外的
 * 一切工具，而这不会有任何一处报错。
 *
 * 判据落在**子代理拿到的工具表**上。
 */
import { describe, expect, it } from 'vitest';

import { childAgentConfig } from '@/composition/subagent';
import type { AgentConfig } from '@/composition/agent';
import type { ResolvedExpert } from '@/expert/types';
import type { Tool } from '@/tools/types';

const SCOUT: ResolvedExpert = {
  name: 'scout',
  description: '只读调研',
  toolNames: ['Read', 'Glob'],
  promptSections: [],
  tier: 'fast',
  mode: 'read-only',
};

function tool(name: string): Tool {
  return {
    name,
    description: name,
    inputSchema: { type: 'object', properties: {} },
    async execute() {
      return { ok: true, output: '' };
    },
  };
}

const BASE = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
} as unknown as AgentConfig;

describe('专家白名单', () => {
  it('调用方给了工具表就按它裁', () => {
    const child = childAgentConfig(
      { ...BASE, tools: [tool('Read'), tool('Write'), tool('subagent_start')] },
      SCOUT,
    );

    expect(child.tools?.map((one) => one.name)).toEqual(['Read']);
  });

  /**
   * **这一条是真正的缺口。** 宿主不传 `tools`，此前 `?.` 短路，白名单形同虚设。
   *
   * 缺省工具面得由调用方在这一刻交出来——`createSubagentSuite` 手里本来就有
   * `knownToolNames`，而装配那一层拿得到装好的 `suite.tools`。
   */
  it('调用方没给工具表时，白名单照样生效', () => {
    const child = childAgentConfig({ ...BASE }, SCOUT, {
      inheritedTools: [tool('Read'), tool('Write'), tool('subagent_start')],
    });

    expect(child.tools?.map((one) => one.name)).toEqual(['Read']);
  });

  it('白名单里点了名却压根不存在的工具，不许凭空造一个', () => {
    const child = childAgentConfig(
      { ...BASE },
      { ...SCOUT, toolNames: ['Read', '不存在的'] },
      {
        inheritedTools: [tool('Read')],
      },
    );

    expect(child.tools?.map((one) => one.name)).toEqual(['Read']);
  });

  it('两处都没有工具可裁时留一张空表，而不是"全都给"', () => {
    const child = childAgentConfig({ ...BASE }, SCOUT);

    // `undefined` 在下游等于"用缺省全套"——那正是这个缺口的形状。
    expect(child.tools).toEqual([]);
  });
});

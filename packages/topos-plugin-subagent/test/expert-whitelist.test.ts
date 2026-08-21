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

import { createAgent } from '@core/composition/agent';
import { childAgentConfig } from '@/child';

import { wiring } from './support/wiring';
import type { AgentConfig } from '@core/composition/agent';
import type { ResolvedExpert } from '@core/expert/types';
import type { Tool } from '@core/tools/types';

import { makeAgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';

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

/** 装配层那一档要一份**真的能跑起来的**配置：真工具面、真沙箱策略、真子代理面。 */
const SUBAGENT = {
  experts: { load: async () => null, list: async () => [] },
  lifecycleId: 'life-1',
  newId: () => 'sub-1',
} as const;

const ASSEMBLED_BASE = {
  modelName: 'topos-test-model',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
  retry: { baseDelayMs: 0, sleep: async () => {} },
  /*
   * **`artifact_publish` 由本文件自己造一份替身塞进去**，而不是引
   * `@topos/plugin-artifact`。
   *
   * 交付面外置之后 core 单独装配出来的表里没有它，而本文件那条「尤其挡住这两类：
   * 写产物与再派一层」正是拿它当"写"那一档的样本——不塞的话父代理手里根本没有
   * 这个名字，`not.toContain` 恒真，用例还绿着，却什么都不守。
   *
   * 造替身而不是加一条跨包依赖：这里要的只是"父代理手里有一个白名单没点名的写工具"，
   * 那个工具具体由谁实现与本判据无关。名字保留原样，因为它就是当初实测撞到的那个。
   */
  extraTools: [tool('artifact_publish')],
  ...wiring({ subagent: SUBAGENT as never }),
} as never;

const READ_ONLY: ResolvedExpert = {
  name: 'researcher',
  description: '只读调研',
  mode: 'read-only',
  tier: 'balanced',
  toolNames: ['Read'],
  promptSections: [],
};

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

/**
 * 上面那些盯的是 `childAgentConfig` **交出去**的那份工具表。它对，但不够——
 * 装配是分槽拼起来的（`composition/tools.ts`）：
 *
 *     [...(config.tools ?? builtin), ...ask, ...work, ...workflow,
 *      ...memory, ...team, ...context, ...artifact, ...extra]
 *
 * 而那份被裁过的表只是**第一个槽**；其后八类连同 `createAgent` 最后追加的子代理面，
 * 全部绕过白名单。实测形态：只读的 researcher、白名单只有 `['Read']`，
 * 最终拿到 8 个工具——含 `artifact_publish`（写）与 `subagent_start`（再派一层）。
 *
 * 所以判据必须落在**装配出来的那张表**上，而不是传参。
 */
describe('专家白名单管住最终工具表', () => {
  it('只读专家的子代理里只有它点名的那些', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const parent = createAgent(fixture.run, ASSEMBLED_BASE);

    const child = childAgentConfig(ASSEMBLED_BASE, READ_ONLY, { inheritedTools: parent.tools });
    const names = createAgent(fixture.run, child).tools.map((tool) => tool.name);

    /*
     * `blob_read` 那条**点名的豁免**（`expertScoped` 里的 `CONTEXT_TOOL_NAMES`）
     * 还在，但它现在只是一句放行：工具本身随溢出一起搬去了 `@topos/plugin-context`，
     * 由那个包经 `toolExtensions` 贡献。core 单独跑时父代理手里就没有它，
     * 裁剪的入参里没有的东西自然不会出现在子代理手里。
     */
    expect(names).toEqual(['Read']);
  });

  it('尤其挡住这两类：写产物与再派一层', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const parent = createAgent(fixture.run, ASSEMBLED_BASE);

    const child = childAgentConfig(ASSEMBLED_BASE, READ_ONLY, { inheritedTools: parent.tools });
    const names = createAgent(fixture.run, child).tools.map((tool) => tool.name);

    expect(names).not.toContain('artifact_publish');
    expect(names).not.toContain('subagent_start');
    expect(names).not.toContain('subagent_wait');
  });

  it('父代理不受影响：没有专家就没有白名单可裁', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createAgent(fixture.run, ASSEMBLED_BASE).tools.map((tool) => tool.name);

    expect(names).toContain('subagent_start');
    expect(names).toContain('artifact_publish');
  });

  it('专家点名了什么就给什么——白名单说了算，两个方向都算', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const parent = createAgent(fixture.run, ASSEMBLED_BASE);
    const withGrep = { ...READ_ONLY, toolNames: ['Read', 'Grep'] } as ResolvedExpert;

    const child = childAgentConfig(ASSEMBLED_BASE, withGrep, { inheritedTools: parent.tools });
    const names = createAgent(fixture.run, child).tools.map((tool) => tool.name);

    // 同上：`blob_read` 住在 `@topos/plugin-context`，core 单独装配时不存在。
    expect(names).toEqual(['Read', 'Grep']);
  });

  it('专家声明的提示词节也要接上——同一处此前一并漏了', async () => {
    const sectioned = { ...READ_ONLY, promptSections: ['deep-research'] } as ResolvedExpert;

    const child = childAgentConfig(ASSEMBLED_BASE, sectioned, { inheritedTools: [] });

    expect(child.expert?.promptSections).toEqual(['deep-research']);
  });
});

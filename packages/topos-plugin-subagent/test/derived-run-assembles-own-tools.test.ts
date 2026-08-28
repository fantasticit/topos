/**
 * **派生运行自己装工具，白名单只在出口裁一次。**
 *
 * ## 它守的是什么
 *
 * `childAgentConfig` 曾经把父运行装配好的工具对象按白名单裁一遍预置进 `config.tools`。
 * 而 `createToolSuite` 会在 `config.tools` 之上**再拼一次** `ask` / `extraTools`、
 * 再跑一遍 `toolExtensions`——于是"由这三个槽进来且在白名单里"的工具装两次，
 * `assertUniqueToolNames` 当场抛，这次派发整个失败。
 *
 * `Skill` 从 `DEFAULT_TOOL_NAMES` 搬进 `@topos/plugin-skill` 的 `toolExtensions` 之后
 * 就是第一个同时满足这两条的（多数专家的 md 没有 `tools` 字段，走默认白名单，
 * 而它在里面）。
 *
 * ## 两半分开测
 *
 * 一组把工具装在 `toolExtensions` 上、另一组装在 `extraTools` 上。**合起来测就分不出
 * 是哪一半在起作用**——而它们各自都能独立撞车。
 *
 * ## 判据落在装配出来的那张表上
 *
 * 断 `childAgentConfig` 的返回值不够：它现在压根不再交工具表。真正会炸的是下一步，
 * 把那份配置装成一个真 agent 的时候。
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

/** 一个由**扩展**贡献的工具。名字取真实那个，因为它就是撞车的那一个。 */
const CONTRIBUTED = 'Skill';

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

const SUBAGENT = {
  experts: { load: async () => null, list: async () => [] },
  lifecycleId: 'life-1',
  newId: () => 'sub-1',
} as const;

/**
 * 一份**装着 `toolExtensions`** 的父配置。
 *
 * 这一行是本文件的全部要害：真实部署里 `Skill` 正是这么进来的
 * （`@topos/plugin-skill` 的 `skillToolExtension`）。少了它，父代理与子代理都
 * 只有一个 `Skill`，这条用例恒绿。
 */
const ASSEMBLED_BASE = {
  modelName: 'topos-test-model',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
  retry: { baseDelayMs: 0, sleep: async () => {} },
  ...wiring({ subagent: SUBAGENT as never }),
  /*
   * **排在 `wiring()` 之后**：那个夹具自己也给 `toolExtensions`（工作项面），
   * 写在它前面会被整键覆盖掉——那正是这条用例第一版三条全红、连"父代理装一次"
   * 都不成立的原因。这里把工作项那份接回来，再补上本文件要的这一个。
   */
  toolExtensions: [
    ...wiring({ subagent: SUBAGENT as never }).toolExtensions,
    () => [tool(CONTRIBUTED)],
  ],
} as never as AgentConfig;

/** 白名单里点了那个由扩展贡献的工具——多数预制专家走的默认白名单就含它。 */
const EXPERT: ResolvedExpert = {
  name: 'researcher',
  description: '只读调研',
  mode: 'read-only',
  tier: 'balanced',
  toolNames: ['Read', CONTRIBUTED],
};

describe('派生运行里的扩展贡献', () => {
  it('父代理自己装一次，正常', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createAgent(fixture.run, ASSEMBLED_BASE).tools.map((one) => one.name);

    // 先证明这个夹具真的把它装进来了：装不进来的话下面那条断言什么都不守。
    expect(names.filter((name) => name === CONTRIBUTED)).toHaveLength(1);
  });

  it('子代理装得起来，且那个工具只有一个', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const child = childAgentConfig(ASSEMBLED_BASE, EXPERT);
    const names = createAgent(fixture.run, child).tools.map((one) => one.name);

    expect(names.filter((name) => name === CONTRIBUTED)).toHaveLength(1);
  });

  /**
   * **能力没有因此少掉。**
   *
   * 与上一条一起看才有意义：把 `tools` 清空也能让上一条绿，而那会把专家手里的
   * `Skill` 一并弄没——现象从"派不出去"变成"派出去了但不会用技能"，更难查。
   */
  it('那个工具确实还在专家手里，不是被一起裁没了', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const child = childAgentConfig(ASSEMBLED_BASE, EXPERT);
    const names = createAgent(fixture.run, child).tools.map((one) => one.name);

    expect(names).toContain(CONTRIBUTED);
  });
});

/**
 * **`extraTools` 是同一条规矩的另一半，而它自己就够撞。**
 *
 * `createToolSuite` 拼的是 `[...(config.tools ?? builtin), ...ask, ...config.extraTools]`
 * ——`config.tools` 里已经有的东西，`extraTools` 会原样再摆一遍，连扩展都不用参与。
 * 宿主经 `extraTools` 交下来的工具（桌面端的交付面正是这么进来的）只要落在专家
 * 白名单里，这次派发就起不来。
 *
 * 单开一组而不是并进上面：那一组把工具装在 `toolExtensions` 上，这一组装在
 * `extraTools` 上——**两条各修各的一半，合在一起测就分不出是哪一半在起作用**。
 */
describe('派生运行里的宿主附加工具', () => {
  const HOST_TOOL = 'artifact_publish';
  const EXTRA_BASE = {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    retry: { baseDelayMs: 0, sleep: async () => {} },
    ...wiring({ subagent: SUBAGENT as never }),
    extraTools: [tool(HOST_TOOL)],
  } as never as AgentConfig;

  /** 白名单里点了那个宿主附加的工具——可写专家写上 `artifact_publish` 是正常配置。 */
  const WRITER: ResolvedExpert = {
    name: 'writer',
    description: '可写撰稿',
    mode: 'workspace-write',
    tier: 'balanced',
    toolNames: ['Read', HOST_TOOL],
  };

  it('父代理自己装一次，正常', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createAgent(fixture.run, EXTRA_BASE).tools.map((one) => one.name);

    expect(names.filter((name) => name === HOST_TOOL)).toHaveLength(1);
  });

  it('子代理装得起来，且那个工具只有一个', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const child = childAgentConfig(EXTRA_BASE, WRITER);
    const names = createAgent(fixture.run, child).tools.map((one) => one.name);

    expect(names.filter((name) => name === HOST_TOOL)).toHaveLength(1);
  });

  it('那个工具确实还在专家手里，不是被一起裁没了', async () => {
    const fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const child = childAgentConfig(EXTRA_BASE, WRITER);
    const names = createAgent(fixture.run, child).tools.map((one) => one.name);

    expect(names).toContain(HOST_TOOL);
  });
});

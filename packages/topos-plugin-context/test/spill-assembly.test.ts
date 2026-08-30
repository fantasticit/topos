/**
 * 溢出策略**经 `createAgent` 真装配一次**之后到底有没有生效。
 *
 * ## 为什么 `spill-policy.test.ts` 顶不了这一条
 *
 * 那一份用例全部直接调 `attachSpillPolicy(...)` 再手工 `dispatchToolCalls`，判据落在
 * **函数返回的那个 outcome 对象**上。它证明的是"这个函数写对了"，证明不了
 * "组合根真的把它接上了"——`register.ts` 里那条 order 20 的拦截器整条删掉，
 * 那一份用例一条都不会红。本仓库出过一模一样的账（`orphanJobsOf` 有实现、有用例、
 * 有导出，全仓零调用者），所以判据必须落在**会话日志里那条 `tool.result` 的正文**上：
 * 那是模型下一步真正看得见的字节，也是"落进日志前就被截断了"这句话的字面含义。
 *
 * ## 它接的是 core 里被删掉的哪两条
 *
 * `packages/topos-core/test/composition/agent-assembly.test.ts` 里原有
 * `outputLimit 接的是溢出策略：…` 与 `spill: false 时输出原样进日志…` 两条。溢出整块
 * 外置之后 core 里没有任何东西会截断，那两条一条永远红、一条永远绿——都不再对任何
 * 实现施加约束，于是在那边删掉，等价覆盖由本文件承担。配置写法跟着改：
 * `outputLimit: 100` → `extensions[SPILL_CONFIG_KEY] = { outputLimit: 100 }`，
 * `spill: false` → `{ enabled: false }`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

await activateKernelPluginDefinition(createKernelPluginRegistry(), CONTEXT_BUILTIN_PLUGIN, {
  provenance: 'builtin',
});
import { SPILL_CONFIG_KEY } from '@/runtime';
import { blobReadToolExtension } from '@/register';
import { TRUNCATION_MARKER, type Tool } from '@topos/core';

import { makeAgentFixture, type AgentFixture } from './support/agent';
import { textStep, toolStep, userInput } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 五千个字符，稳稳超过用例设的 100 字符阈值。 */
const FULL = 'x'.repeat(5_000);

/**
 * 一个**自己一个字符都不截**的工具。
 *
 * 这不是省事——它正是被测的性质：截断只发生在拦截点上，因此"哪个工具漏了截断"
 * 从结构上就不可能存在，而漏截断的后果没有任何地方能发现（模型把半截数据当全部）。
 */
function bulkTool(): Tool {
  return {
    name: 'Bulk',
    description: '吐一大坨',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => ({ ok: true, output: FULL }),
  };
}

/** 日志里第一条 `tool.result` 的正文。**模型下一步看见的就是它**。 */
async function firstToolOutput(target: AgentFixture): Promise<string> {
  const results = (await target.records()).filter((event) => event.type === 'tool.result');
  expect(results).toHaveLength(1);
  return results[0]?.type === 'tool.result' ? results[0].output : '';
}

describe('真装配：溢出策略接在一次运行上', () => {
  it('超阈的工具输出在落进会话日志前就被截断了——工具自己一个字符都没截', async () => {
    fixture = await makeAgentFixture([
      toolStep([{ callId: 'c1', name: 'Bulk' }]),
      textStep('看完了'),
    ]);
    const agent = fixture.agent({
      extensions: { [SPILL_CONFIG_KEY]: { outputLimit: 100 } },
      toolExtensions: [blobReadToolExtension()],
      extraTools: [bulkTool()],
    });

    await agent.start({ input: userInput('跑一下') });

    const output = await firstToolOutput(fixture);
    expect(output).toContain(TRUNCATION_MARKER);
    expect(output.length).toBeLessThan(FULL.length);
    // 阈值真的被读进去了：没读的话截到的是缺省 `DEFAULT_TOOL_OUTPUT_LIMIT`，
    // 那是个远大于 100 的数，而全文只有 5000 字符——两者分得开。
    expect(output.length).toBeLessThan(1_000);
    // 回读工具跟着溢出一起装上：有定位符可回读，模型才够得着被截掉的那一半。
    expect(agent.tools.map((tool) => tool.name)).toContain('blob_read');
  });

  it('关掉溢出后输出原样进日志，且 blob_read 一并不装——宿主自己接管截断的那条路', async () => {
    fixture = await makeAgentFixture([
      toolStep([{ callId: 'c1', name: 'Bulk' }]),
      textStep('看完了'),
    ]);
    const spill = { enabled: false };
    const agent = fixture.agent({
      extensions: { [SPILL_CONFIG_KEY]: spill },
      // **同一份配置递给两处**：拦截器与工具贡献必须同源，否则"装了工具却没有溢出"
      // 这种组合会悄悄出现——那是个每次调用都被白名单拒绝的选项，模型只会反复试它。
      toolExtensions: [blobReadToolExtension(spill)],
      extraTools: [bulkTool()],
    });

    await agent.start({ input: userInput('跑一下') });

    expect(await firstToolOutput(fixture)).toBe(FULL);
    expect(agent.tools.map((tool) => tool.name)).not.toContain('blob_read');
  });
});

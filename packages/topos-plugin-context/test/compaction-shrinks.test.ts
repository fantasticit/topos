/**
 * **压缩必须真的把占用压下去。**
 *
 * ## 被这条用例钉住的那个 bug
 *
 * 保留窗口从前只按**条数**划：留最近十条模型可见事件。而上下文的大头从来不是
 * "最近几条"，是**少数几条巨大的消息**（一次 `find /` 的输出、一整份贴进来的文件、
 * 一段几百行的代码）——按条数留，它们必然整个落在窗口里，于是被折叠掉的只有最早
 * 那几条短消息，换来的摘要比它们加起来还长。
 *
 * 结果是压缩**系统性地无效，而且不报错**。用户实测记下的两次都是净增：
 *
 * ```
 * 已压缩历史：遮蔽到第 10 条，估算用量 12796 → 13415 token。
 * 已压缩历史：遮蔽到第 37 条，估算用量 15288 → 15459 token。
 * ```
 *
 * 更坏的是它会立刻再触发一次（仍然超阈值），每次再加一条摘要——越压越大。
 *
 * ## 判据为什么落在"占用真的降了"上
 *
 * 断言"遮蔽到第几条"是不行的：那正是坏掉的那个版本**也满足**的东西——它确实遮蔽了，
 * 只是遮蔽的是最不值钱的那几条。唯一有区分力的判据是压缩前后的估算值本身。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { activateKernelPluginDefinition, createKernelPluginRegistry } from '@topos/core';
import { CONTEXT_BUILTIN_PLUGIN } from '@/builtin-plugin';

await activateKernelPluginDefinition(createKernelPluginRegistry(), CONTEXT_BUILTIN_PLUGIN, {
  provenance: 'builtin',
});

import { attachAutoCompaction } from '@/auto-compact';
import { estimateContextTokens } from '@/estimate';
import { AGENT_PRE_STEP, type PreStepPayload } from '@core/loop/events';
import { createRegistry } from '@core/registry/index';
import { deriveMessages } from '@core/session/derive';

import {
  createFakeModelClient,
  openTempSession,
  seedHistory,
  type TempSession,
} from './compaction-support';

let session: TempSession | undefined;

afterEach(async () => {
  await session?.cleanup();
  session = undefined;
});

const PAYLOAD: PreStepPayload = {
  runId: 'r1',
  sessionId: 'sess-1',
  turnIndex: 0,
  stepIndex: 0,
  claim: { inputs: [] },
  owesTools: false,
};

async function runPreStep(registry: ReturnType<typeof createRegistry>): Promise<void> {
  await registry.events.run(AGENT_PRE_STEP, PAYLOAD, async () => ({
    kind: 'proceed' as const,
    claim: PAYLOAD.claim,
  }));
}

async function estimateOf(target: TempSession): Promise<number> {
  const history = deriveMessages(target.log.sessionId, await target.log.records());
  return estimateContextTokens(history.messages).estimatedTokens;
}

/** 一条巨大的工具输出。**这就是真实上下文里的大头长的样子。** */
async function hugeToolResult(target: TempSession, callId: string): Promise<void> {
  await target.log.append([
    {
      type: 'assistant.message',
      text: '我看一下目录。',
      toolCalls: [{ callId, name: 'Bash', input: { command: 'find .' } }],
    },
    {
      type: 'tool.result',
      callId,
      name: 'Bash',
      output: '/some/very/long/path/that/goes/on.ts\n'.repeat(400),
    },
  ]);
}

describe('压缩把占用压下去', () => {
  /**
   * **大头在最近几条里**——正是坏掉的那个版本压不动的形状。
   *
   * 两条巨大的工具结果就摆在保留窗口的条数范围内（缺省留十条），只按条数划窗口的话
   * 它们一条都动不了。
   */
  it('大头落在最近几条时也压得动，且压完确实变小', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await hugeToolResult(session, 'c-huge-1');
    await hugeToolResult(session, 'c-huge-2');
    await session.log.append([{ type: 'user.message', text: '继续' }]);

    const before = await estimateOf(session);
    const registry = createRegistry();
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient({ texts: ['这是一段很短的摘要。'] }),
      model: 'summarizer',
      lifecycleId: 'life-1',
      // 阈值低到必然触发；保留窗口的 token 预算按缺省的三成算（= 1200）。
      limitTokens: 4_000,
      threshold: 0.1,
    });

    await runPreStep(registry);

    const after = await estimateOf(session);
    expect(await session.log.records().then((rs) => rs.map((r) => r.value.type))).toContain(
      'compaction.summary',
    );
    // 唯一有区分力的判据：**数字真的降了**。
    expect(after).toBeLessThan(before);
    // 而且要降得像回事——留下的那一段不该还占着大半。
    expect(after).toBeLessThan(before / 2);
  });

  /**
   * **保留窗口的 token 预算说了算，条数上限抬多高都一样。**
   *
   * 这条与上一条的差别只有一个字段（`keepRecentEvents: 1000`），而坏掉的那个版本
   * 在这个配置下**一条都遮蔽不了**——它只看条数。
   */
  it('条数上限抬到覆盖全部历史时，token 预算仍然把窗口收住', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await hugeToolResult(session, 'c-huge-3');
    await session.log.append([{ type: 'user.message', text: '继续' }]);

    const before = await estimateOf(session);
    const registry = createRegistry();
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient({ texts: ['短摘要。'] }),
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 4_000,
      threshold: 0.1,
      keepRecentEvents: 1_000,
    });

    await runPreStep(registry);

    expect(await estimateOf(session)).toBeLessThan(before);
  });
});

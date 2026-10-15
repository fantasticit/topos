/**
 * **桌面宿主真的把提问通道递给了子代理面。**
 *
 * ## 为什么这条不能只在插件包里测
 *
 * `dispatchRefusal` 在 `@topos/plugin-subagent` 里有它自己那一组用例，但那些用例
 * 手工递一个 `ask` 进去——**它们证明不了这个组合根递了**。而"不给 `ask` 即整档确认
 * 不存在"正是这一档的设计（`SubagentSuiteConfig.ask`）：漏掉 `run-wiring.ts` 里
 * 那一行，行为退回到发射后不管，**一条用例都不会红，界面上也没有任何现象**。
 * 这就是本仓 Wire 那条纪律点名要防的形态。
 *
 * ## 判据落在模型的历史上，不落在工具的返回值上
 *
 * 两条断言各守一头：**用户看得到那段任务说明全文**（否则他在对着一个省略号点同意），
 * 以及**他写的那句话原样回到了模型手里**（那是模型改写任务说明唯一能依据的东西）。
 * 后者用的是一个只可能从用户那边来的字符串，因此它一旦出现在下一轮请求里，
 * 「组合根 → 工具 → 应答通道 → 模型历史」这条链就整条通着。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { SUBAGENT_DISPATCH_CHOICES } from '@topos/plugin-subagent';
import subagentPlugin from '@test-plugin/subagent';
import workPlugin from '@test-plugin/work';

import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';
import { OFFICIAL_PLUGIN_CATALOG } from '../fixtures/official-plugin-catalog.js';
import { contributionsOf } from '@host-test/plugin-contribution-fixture.js';

/** 本用例要官方插件的真实清单：缺省目录换成桌面发行策略选中的那一份。 */
const withHost: typeof platformWithHost = (run, options = {}) =>
  platformWithHost(run, { pluginCatalog: OFFICIAL_PLUGIN_CATALOG, ...options });

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 预制包 `product-strategy-team` 的一位成员：清单点名，因此派得动。 */
const EXPERT = 'requirement-analyst';
/** 任务说明全文。**用户必须看得到它整段**——这一档要守的就是这段文字。 */
const TASK = '把结算模块从入口到落盘读一遍，只回一句结论：它有没有重复扣款的口子';
/** 用户写的那句话。只可能从应答通道来，因此它出现在模型历史里即证明整条链通着。 */
const REASON = '范围太大，先只看退款那一条路径';

function dispatchesOnce(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let dispatched = false;
  return {
    id: 'dispatch-once',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (dispatched) {
        yield { type: 'text_delta', text: '好，我改一下再派' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        dispatched = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'subagent_start' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ expert: EXPERT, task: TASK }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

interface RunFacts {
  readonly requests: readonly TransportRequest[];
  /** 这一轮里宿主向用户发出的那些提问。 */
  readonly asked: readonly { readonly prompt: string; readonly choiceIds: readonly string[] }[];
}

/**
 * 跑一轮**真的**：真 driver、真装配、真应答通道。用户按 `reply` 那样作答。
 *
 * `reply` 由调用方给，因为两条用例要的是两种作答——只有"照单同意"一种的话，
 * 拒绝那条路上的行为压根没被走到。
 */
async function runDispatch(reply: (id: string, host: ToposHost) => void): Promise<RunFacts> {
  const transport = dispatchesOnce();
  const asked: { prompt: string; choiceIds: readonly string[] }[] = [];
  const pluginContributions = await contributionsOf([
    { id: '@topos/plugin-work', module: workPlugin },
    { id: '@topos/plugin-subagent', module: subagentPlugin },
  ]);
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-confirm', 'w1');
      await new Promise<void>((resolve) => {
        // `attach` 当场就补一条 `idle`（会话刚建好）：不等到真跑起来再认这条相位，
        // 用例会在提交之前就收工。
        let running = false;
        const listener = (envelope: AgentEnvelope): void => {
          if (envelope.type === 'status' && envelope.phase === 'running') {
            running = true;
          }
          const frame = envelope.type === 'frame' ? envelope.frame : undefined;
          const asking = frame as
            | {
                kind?: string;
                id?: string;
                request?: { prompt?: string; choices?: readonly { id: string }[] };
              }
            | undefined;
          if (asking?.kind === 'request' && asking.id !== undefined) {
            asked.push({
              prompt: asking.request?.prompt ?? '',
              choiceIds: (asking.request?.choices ?? []).map((choice) => choice.id),
            });
            const requestId = asking.id;
            /*
             * **不能在这一刻同步回答**：请求帧先发、等待槽后挂（`run-driver.ts` 里
             * `emitFrame` 排在 `parkInput` 之前），同步答会撞上一个还不存在的槽，
             * 那个 promise 就永远悬着。排到下一个微任务，而不是靠墙钟去赌。
             */
            queueMicrotask(() => {
              reply(requestId, host);
            });
          }
          if (running && envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        };
        const stop = host.onEnvelope(listener);
        // 帧只发给**订阅了这条会话**的监听器（`deliverScoped`）：不 attach 就收不到那一问。
        host.attach(listener, 's-confirm');
        void host.submit('s-confirm', '查一下结算模块', 'workspace-write');
      });
    },
    { transport, pluginContributions },
  );
  return { requests: transport.requests, asked };
}

describe('桌面宿主派子代理之前先问用户一句', () => {
  it('问出去的那一句里有专家名与任务说明全文，并给得出一个「同意」选项', async () => {
    const facts = await runDispatch((id, host) => {
      host.answerRequest('s-confirm', id, {
        type: 'input',
        outcome: 'answered',
        choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
      });
    });

    const [question] = facts.asked;
    expect(question?.prompt).toContain(EXPERT);
    // **全文，不是摘要**：截断它等于让用户对着一段省略号点同意。
    expect(question?.prompt).toContain(TASK);
    expect(question?.choiceIds).toContain(SUBAGENT_DISPATCH_CHOICES.yes);
  });

  it('用户写下的那句话原样回到模型手里，成为它改写任务说明的依据', async () => {
    const facts = await runDispatch((id, host) => {
      // **自由文本即视为不同意 + 理由**：两端在用户不选选项、直接写字时递的就是这个形状。
      host.answerRequest('s-confirm', id, { type: 'input', outcome: 'answered', value: REASON });
    });

    // 模型确实被叫回来重来了一轮——否则下面那条会对着一个不存在的请求成立。
    expect(facts.requests.length).toBeGreaterThan(1);
    expect(JSON.stringify(facts.requests[1]?.messages ?? [])).toContain(REASON);
  });
});

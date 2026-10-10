/**
 * **随仓预制的专家，被派出去那一次用的是它自己的正文，不是宿主的人格。**
 *
 * ## 这条守的是整条链，不是其中一段
 *
 * `packages/topos-experts/assets/product-strategy-team/agents/requirement-analyst.md`
 * 那几十行正文要走完六段才到得了模型：
 *
 *  1. `builtinExpertPackages` 从随仓资产里读出这个包（不过授信账本，理由在那个包的文件头）；
 *  2. `expertPackageSource` 让 `requirement-analyst` 成为一个派得动的名字；
 *  3. `expertDefinitionsOf` 把它的正文按名字记进一张表；
 *  4. `run-wiring.ts` 把那张表填进 `SUBAGENT_CONFIG` 的 `definitions`；
 *  5. `childAgentConfig` 按名字取出来，填进 `AgentConfig.expert.definition`；
 *  6. core 的 `overridesOf` → `personaOverrideOf` → `applySectionOverrides`
 *     把 `persona` 那一节**整个换掉**。
 *
 * 中间任何一段断掉，现象都是**同一个且不报错**：子代理照常跑完，只是它以「Topos，
 * 用户的智能管家」的身份在写 PRD。`topos-expert-market` 的已知口子 ⑧ 记的就是这个。
 *
 * ## 两条断言缺一不可
 *
 * 只断言「有它自己的正文」的话，一份**追加在人格节后面**的实现照样能过——而那正是
 * `prompt/override.ts` 整个模块要防的形态（两节 id 不同、order 合法、装配成功，
 * 现象只是"这个专家有时候像它、有时候不像"）。所以第二条断言的是宿主那句人格
 * **不在了**。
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
import { BRAND_NAME } from '@/brand.js';

/** 本用例要官方插件的真实清单：缺省目录换成桌面发行策略选中的那一份。 */
const withHost: typeof platformWithHost = (run, options = {}) =>
  platformWithHost(run, { pluginCatalog: OFFICIAL_PLUGIN_CATALOG, ...options });

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 预制包 `product-strategy-team` 的一位成员：清单点名，因此派得动。 */
const EXPERT = 'requirement-analyst';
/** 它自己那份 md 的正文里的一句。**取正文不取 frontmatter**——描述那条另有来源。 */
const OWN_PERSONA = '你是析客，产品战略团队的需求分析师。';
/** 宿主的 `prompts/05-persona.md` 那一节。被替换掉之后它一个字都不该在。 */
/*
 * 宿主那句人格。**名字从常量拼**，不写死——改名那一轮这里漏了网，而它断言的是
 * 「没召唤时仍是宿主的人格」，写死的话改完名字这条会红在一个与它无关的理由上。
 */
const HOST_PERSONA = `你是 **${BRAND_NAME}，用户的智能管家**`;

/**
 * 第一次请求派一个子代理，其余一律说一句话收场。
 *
 * 用真的 `subagent_start` 而不是直接调 `childAgentConfig`：要验的正是"模型这么做的
 * 时候，那个专家真的带着自己的正文跑起来"。
 */
function dispatchesToExpert(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let dispatched = false;
  return {
    id: 'dispatch-expert',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (dispatched) {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        dispatched = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'subagent_start' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ expert: EXPERT, task: '给这个功能写一份 PRD' }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 第一次请求问一次「有谁可派」，其余说一句话收场。 */
function asksForExperts(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  let asked = false;
  return {
    id: 'ask-experts',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      if (asked) {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        asked = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'subagent_experts' };
        yield { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{}' };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function systemTextOf(request: TransportRequest): string {
  const system = request.messages.find((message) => message.role === 'system');
  return system === undefined ? '' : JSON.stringify(system);
}

async function requestsOfRun(
  scripted?: ModelTransport & { readonly requests: TransportRequest[] },
): Promise<readonly TransportRequest[]> {
  const transport = scripted ?? dispatchesToExpert();
  const pluginContributions = await contributionsOf([
    { id: '@topos/plugin-work', module: workPlugin },
    { id: '@topos/plugin-subagent', module: subagentPlugin },
  ]);
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-prebuilt', 'w1');
      await new Promise<void>((resolve) => {
        /*
         * **`attach` 当场就补一条 `idle`**（会话刚建好）：不等到真跑起来再认这条相位，
         * 用例会在提交之前就收工（`desktop-theme-wire.test.ts` 同一条）。
         */
        let running = false;
        const listener = (envelope: AgentEnvelope): void => {
          if (envelope.type === 'status' && envelope.phase === 'running') {
            running = true;
          }
          /*
           * **替用户点一次「开始执行」。**
           *
           * 这个宿主把提问通道递给了子代理面，于是 `subagent_start` 在真正派人之前
           * 会停下来问一句（`plugin-subagent` 的 `dispatchRefusal`）。没人答的话这次
           * 运行就永远停在 `needs-input`，而本文件要验的是人格那条链，不是那道闸。
           *
           * **不能在这一刻同步回答**：请求帧先发、等待槽后挂（`run-driver.ts` 里
           * `emitFrame` 排在 `parkInput` 之前），同步答会撞上一个还不存在的槽。
           * 排到下一个微任务，而不是靠一个墙钟 sleep 去赌——真客户端隔着一条
           * WebSocket，天然不会这么快。
           */
          const frame = envelope.type === 'frame' ? envelope.frame : undefined;
          const asked = frame as { kind?: string; id?: string } | undefined;
          if (asked?.kind === 'request' && asked.id !== undefined) {
            const requestId = asked.id;
            queueMicrotask(() => {
              host.answerRequest('s-prebuilt', requestId, {
                type: 'input',
                outcome: 'answered',
                // 与工具那一侧同一个常量：抄一份字面量过去，改名那天这条会在
                // 「用户明明点了同意」的情况下挂死。
                choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
              });
            });
          }
          if (running && envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        };
        const stop = host.onEnvelope(listener);
        // 帧只发给**订阅了这条会话**的监听器（`deliverScoped`）：不 attach 就收不到那一问。
        host.attach(listener, 's-prebuilt');
        void host.submit('s-prebuilt', '写份 PRD', 'workspace-write');
      });
    },
    { transport, pluginContributions },
  );
  return transport.requests;
}

describe('随仓预制的专家被派出去', () => {
  it('子代理那一次请求的系统提示词里是它自己 md 的正文，宿主那句人格已经不在', async () => {
    const requests = await requestsOfRun();
    const child = requests.map(systemTextOf).find((text) => text.includes('析客'));

    // 先证明那次请求真的发生过：找不到的话下面两条断言会对着空串成立。
    expect(child).toBeTypeOf('string');
    expect(child).toContain(OWN_PERSONA);
    // **替换而不是追加**：宿主那一节被剔出装配面，不是躺在它旁边。
    expect(child).not.toContain(HOST_PERSONA);
  });

  it('父代理那一次仍然是宿主的人格——换掉的只是被派出去的那一次', async () => {
    const requests = await requestsOfRun();
    const parent = systemTextOf(requests[0] as TransportRequest);

    expect(parent).toContain(HOST_PERSONA);
    expect(parent).not.toContain(OWN_PERSONA);
  });

  /**
   * **名单不在系统提示词里，而模型问得出来。**
   *
   * 这一条从前断的是"`EXPERT` 出现在第一次请求的系统提示词里"。改判的理由是体积：
   * 那份名单实测 7,762 字符、每一轮请求都发，而绝大多数轮次一个专家都不派
   * （`topos-expert-market` 已知口子 ⑩）。名单改由 `subagent_experts` 按需取。
   *
   * 判据因此挪到**有区分力的那一层**，不是放宽：不再问"提示词里有没有这个名字"，
   * 而是问**模型手上有没有一条把它拿到的路**——它调一次 `subagent_experts`，
   * 下一次请求的历史里就该逐字带着这个名字。这一条比原来的更强：原来的只证明
   * 字符串在提示词里，这一条证明整条链（工作区专家来源 → 插件工具 → 模型历史）通着。
   */
  it('模型调一次 subagent_experts，下一次请求的历史里就带着这位预制专家', async () => {
    const requests = await requestsOfRun(asksForExperts());

    // 第一轮：提示词里没有名单，模型手上只有工具表。
    expect(systemTextOf(requests[0] as TransportRequest)).not.toContain(EXPERT);
    // 第二轮：它自己问出来了。
    expect(JSON.stringify(requests[1]?.messages ?? [])).toContain(EXPERT);
  });

  it('名单一个字都不在系统提示词里——那 7 KB 正是这一刀要省的', async () => {
    const requests = await requestsOfRun();

    expect(systemTextOf(requests[0] as TransportRequest)).not.toContain(EXPERT);
  });
});

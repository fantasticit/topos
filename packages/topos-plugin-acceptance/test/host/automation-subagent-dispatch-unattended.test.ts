/**
 * **无人值守的运行不许停在一道没人会回答的题上。**
 *
 * ## 这份用例补的是一个会把整个宿主拖垮的死锁
 *
 * 定时任务触发走的是同一条 `host.submit`，因此也走同一个 `ask`：`subagent_start` 在派人
 * 之前要问用户一句。而那条会话**没有任何客户端在看**——产不出 `unavailable`
 * （`topos-app` 的 `pending-request.ts` 只对 `$unknown` 请求回它）、没有人 `answer`，
 * 而收掉挂起槽的 `dropSession` 与还并发预算的 `runBudget.release()` 都写在运行收尾的
 * `finally` 里，运行正卡在这一步。
 *
 * 后果不止这一轮跑不完：那一格并发预算**一直占着**，四条这样的任务之后整个桌面宿主
 * 不再接新运行（`DEFAULT_MAX_CONCURRENT_RUNS`），而屏幕上没有任何一处说得出为什么。
 *
 * ## 判据
 *
 * 三条，缺一不可：
 *
 *  1. **这一轮真的收尾了**——卡死的形态就是永远等不到 `idle`，因此"等到了"本身即断言
 *     （卡死时这条用例以超时变红，而不是靠一句墙钟 sleep 去猜）；
 *  2. **一次都没打扰任何人**——无人值守下一条请求帧都不该发出去；
 *  3. **子代理照常派得出去**——`unavailable` 不是"用户拒绝"（协议 `requests.ts`），
 *     判成拒绝的话每一条会派人的定时任务都以失败收场，而这台机器上从头到尾没有过一个用户。
 *
 * 外加一条**负控制**：交互式提交那条路一个字都不许变，那道题照旧摆到人面前。少了它，
 * 上面三条在"确认闸被整块拆掉"时同样全绿——那样它守的就不是这一档。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { SUBAGENT_DISPATCH_CHOICES } from '@topos/plugin-subagent';
import { startScheduleLoop } from '@topos/plugin-automation/node';
import type { AutomationTask } from '@topos/plugin-automation';

import { createAutomationDispatch } from '@topos/plugin-automation/node/dispatch';
import { automationStoreFor } from '@topos/plugin-automation/node/host-state';
import type { ToposHost } from '@/host.js';
import { createPluginPlatformContext } from '@/plugin-platform-context.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, provisionModel, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-subagent', '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

type TestHostOptions = NonNullable<Parameters<typeof platformWithHost>[1]>;

function withHost<T>(
  run: (host: ToposHost, home: string) => Promise<T>,
  options: TestHostOptions = {},
): Promise<T> {
  return platformWithHost(run, {
    ...options,
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 2026-06-01T12:00:00Z。任务的锚点与墙钟都钉在这里。 */
const T0 = Date.UTC(2026, 5, 1, 12, 0, 0);

/** 预制包 `product-strategy-team` 的一位成员：清单点名，因此派得动。 */
const EXPERT = 'requirement-analyst';

/**
 * 一开口就派人，随后闭嘴。
 *
 * **第二次之后必须闭嘴**：重复同一个调用会让这条会话在派人与等待之间来回，用例挂死的
 * 原因就不再是被测的那件事。子代理自己的那次请求也走这个端点，落在闭嘴那条分支上。
 */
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
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      } else {
        dispatched = true;
        yield { type: 'tool_call_start', callId: 'c1', name: 'subagent_start' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ expert: EXPERT, task: '把结算模块读一遍，只回一句结论' }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 这一轮里 `subagent_start` 那次调用的返回值。找不到即 `undefined`。 */
function dispatchResultOf(
  requests: readonly TransportRequest[],
): { readonly isError?: boolean } | undefined {
  for (const request of requests) {
    for (const message of request.messages) {
      const parts = (message as { content?: readonly unknown[] }).content ?? [];
      for (const part of parts) {
        const one = part as { kind?: string; callId?: string; isError?: boolean };
        if (one.kind === 'tool_result' && one.callId === 'c1') {
          return one;
        }
      }
    }
  }
  return undefined;
}

/**
 * 盯住一条会话：它问出去的那些题，以及它跑完没有。
 *
 * **监听必须在提交之前挂上**（帧只发给 attach 过这条会话的监听器），而 `attach` 对一条
 * 还不存在的会话是安全的——定时任务那条路的会话标识是算得出来的。
 *
 * `reply` 不给即**一个字都不回**：那正是无人值守的真实处境，也是这份用例要走的那条路。
 */
function watch(
  host: ToposHost,
  sessionId: string,
  reply?: (id: string, host: ToposHost) => void,
): { readonly askedIds: readonly string[]; readonly settled: Promise<void> } {
  const askedIds: string[] = [];
  let started = false;
  let done = (): void => undefined;
  const settled = new Promise<void>((resolve) => {
    done = resolve;
  });
  const listener = (envelope: AgentEnvelope): void => {
    if (envelope.type === 'status' && envelope.sessionId === sessionId) {
      if (envelope.phase === 'running') {
        started = true;
      } else if (started && (envelope.phase === 'idle' || envelope.phase === 'error')) {
        done();
      }
    }
    const frame = envelope.type === 'frame' ? envelope.frame : undefined;
    const asking = frame as { kind?: string; id?: string } | undefined;
    if (asking?.kind !== 'request' || asking.id === undefined) {
      return;
    }
    askedIds.push(asking.id);
    const requestId = asking.id;
    /*
     * **不能在这一刻同步回答**：请求帧先发、等待槽后挂（`run-driver.ts` 里 `emitFrame`
     * 排在 `parkInput` 之前），同步答会撞上一个还不存在的槽，那个 promise 就永远悬着。
     * 排到下一个微任务，而不是靠墙钟去赌。
     */
    queueMicrotask(() => {
      reply?.(requestId, host);
    });
  };
  host.onEnvelope(listener);
  host.attach(listener, sessionId);
  return { askedIds, settled };
}

function taskOf(): AutomationTask {
  return {
    taskId: 'nightly',
    name: '每日汇总',
    enabled: true,
    workspaceId: 'w1',
    prompt: '找个人去查结算模块',
    approvedMode: 'workspace-write',
    networkRead: false,
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'once', atEpochMs: T0 },
  };
}

/** 走真路径触发一次定时任务：`loop` → `dispatch` → `host.submit` → `defaultDriver`。 */
async function fireTask(host: ToposHost, settled: Promise<void>): Promise<void> {
  const store = automationStoreFor(host);
  await store.writeTask(taskOf());
  const loop = startScheduleLoop({
    store,
    now: () => T0,
    dispatch: createAutomationDispatch(createPluginPlatformContext(host)),
    tickIntervalMs: 30_000,
    // 不排任何东西：本文件靠 `tick()` 手动推一拍。
    schedule: () => () => undefined,
    onRoundComplete: () => undefined,
  });
  try {
    await loop.tick();
    await settled;
  } finally {
    loop.stop();
  }
}

describe('无人值守的运行派子代理', () => {
  it('不问任何人、不挂起，子代理照常派得出去', async () => {
    const transport = dispatchesOnce();
    await withHost(
      async (host: ToposHost) => {
        await openWorkspace(host);
        await provisionModel(host);

        const sessionId = `auto-nightly-${String(T0)}`;
        const watched = watch(host, sessionId);
        await fireTask(host, watched.settled);

        // 一条请求帧都没有：这台机器上从头到尾没有过一个能回答的人。
        expect(watched.askedIds).toEqual([]);
        expect(transport.requests[0]?.tools?.map((tool) => tool.name)).toContain('subagent_start');
        const settled = dispatchResultOf(transport.requests);
        // 先证明那次调用真的回来过：找不到的话下面那条会对着 `undefined` 成立。
        expect(settled).not.toBe(undefined);
        expect(settled?.isError).toBe(false);
      },
      { transport },
    );
  });

  /**
   * **负控制。** 有人在场那条路一个字都不许变：那道题照旧摆到他面前，由他点头才派。
   *
   * 少了这一条，上面那条在"派发确认被整块拆掉"时同样绿——那样它守的就不是这一档，
   * 而是"这个宿主根本不问人"。
   */
  it('有人在场时照旧问一句，由他点头才派', async () => {
    const transport = dispatchesOnce();
    await withHost(
      async (host: ToposHost) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('s-manual', 'w1');

        const watched = watch(host, 's-manual', (id, live) => {
          live.answerRequest('s-manual', id, {
            type: 'input',
            outcome: 'answered',
            choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
          });
        });
        await host.submit('s-manual', '找个人去查结算模块', 'workspace-write');
        await watched.settled;

        expect(watched.askedIds.length).toBeGreaterThan(0);
        expect(dispatchResultOf(transport.requests)?.isError).toBe(false);
      },
      { transport },
    );
  });
});

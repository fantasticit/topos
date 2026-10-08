/**
 * `session.replay`：把**一条会话**摊成它的每一次运行（`topos-observability` §8 的续）。
 *
 * 折叠本身是 core 的纯函数，已经有自己的用例。这里守的是宿主这一层独有的三件事：
 * 读日志走的是**会抛的**那条路、参数怎么解、以及**重开桌面之后还选得到历史会话**。
 */
import { appendFile } from 'node:fs/promises';

import { openSessionLog } from '@topos/core';
import type { ModelStreamChunk, ModelTransport, SessionEvent, TransportRequest } from '@topos/core';
import type { SessionReplay } from '@topos/core/observability';
import { pluginKeyOf } from '@topos/plugin-contract';
import {
  COMPACTION_FINISHED_EVENT,
  COMPACTION_STARTED_EVENT,
  COMPACTION_SUMMARY_EVENT,
  compactionFinishedEvent,
  compactionStartedEvent,
  compactionSummaryEvent,
} from '@topos/plugin-context';
import { MEMORY_CONTEXT_EVENT, memoryContextEvent } from '@topos/plugin-memory';
import { childSessionIdOf } from '@topos/plugin-subagent';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';
import type { HostSession, JsonRpcResponse } from '@/types.js';

import {
  openWorkspace,
  provisionModel,
  tempHome,
  withHost as platformWithHost,
} from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-memory']));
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

interface ReplayResult {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly replay: SessionReplay;
}

function resultOf<T>(response: JsonRpcResponse): T {
  if (!('result' in response)) {
    throw new Error(`RPC 失败：${JSON.stringify(response)}`);
  }
  return response.result as T;
}

function usageOf(input: number) {
  return {
    inputTokens: input,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 1,
    wallMs: 1_234,
  };
}

const WIRE_USAGE = {
  inputTokens: 1,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

/** 走真实宿主运行链的最小传输层；它只负责让这一轮确定性收场。 */
function sayingTransport(): ModelTransport {
  return {
    id: 'trajectory-timing-wire',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '完成' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: WIRE_USAGE };
    },
  };
}

/** 等真实运行从 running 回到 idle；不使用固定墙钟等待。 */
async function waitForSettledRun(host: ToposHost, sessionId: string): Promise<void> {
  let started = false;
  await new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (envelope.type !== 'status' || envelope.sessionId !== sessionId) {
        return;
      }
      if (envelope.phase === 'running') {
        started = true;
        return;
      }
      if (started && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    });
    void host.submit(sessionId, '记录这一轮', 'read-only');
  });
}

/** 一次跑成了的运行；系统提示词照实测形状写在 `run.model` **之前**。 */
function okRun(runId: string, input: number) {
  return [
    { type: 'system.prompt', text: '你是一个 agent' },
    { type: 'run.model', runId, model: 'demo' },
    { type: 'session.notice', level: 'info', message: '起', code: 'topos.turn.started', at: 1 },
    { type: 'user.message', text: '干活' },
    { type: 'assistant.message', text: '好', toolCalls: [{ callId: `${runId}-c1`, name: 'Read' }] },
    { type: 'tool.result', callId: `${runId}-c1`, name: 'Read', output: 'ok' },
    { type: 'session.notice', level: 'info', message: '收', code: 'topos.turn.ended', at: 2 },
    { type: 'run.settled', runId, status: 'ok', usage: usageOf(input), steps: 1 },
  ] as const satisfies readonly SessionEvent[];
}

/** 一次死在工具启动上的运行——今天那个真实场景（cwd 不在盘上 → `launch-failed`）。 */
function failedRun(runId: string) {
  return [
    { type: 'run.model', runId, model: 'demo' },
    { type: 'session.notice', level: 'info', message: '起', code: 'topos.turn.started', at: 3 },
    { type: 'user.message', text: '再来' },
    { type: 'assistant.message', toolCalls: [{ callId: `${runId}-c2`, name: 'Bash' }] },
    {
      type: 'tool.result',
      callId: `${runId}-c2`,
      name: 'Bash',
      output: '进程未能启动',
      isError: true,
      code: 'launch-failed',
    },
    {
      type: 'run.settled',
      runId,
      status: 'error',
      usage: usageOf(5),
      steps: 1,
      errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
    },
  ] as const satisfies readonly SessionEvent[];
}

async function writeSession(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
  events: readonly SessionEvent[],
): Promise<void> {
  const workspace = await host.workspaceOf(workspaceId);
  await openSessionLog({ store: workspace.events, sessionId }).append(events);
}

async function corruptSession(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<void> {
  const segment = host.process.layout.session(host.userId, workspaceId, sessionId).eventsSegment(0);
  await appendFile(segment, '{ 这不是 JSON\n');
}

function replay(host: ToposHost, params: Record<string, unknown>): Promise<JsonRpcResponse> {
  return dispatchControl(host, { jsonrpc: '2.0', id: 1, method: 'session.replay', params });
}

describe('session.replay', () => {
  it('Context owner 经真实 catalog 接管压缩回放，撤销后同一日志降级为中性记录', async () => {
    const contextPlugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-context', '@topos/plugin-work']),
    );
    const events: readonly SessionEvent[] = [
      { type: 'run.model', runId: 'r1', model: 'demo' },
      compactionStartedEvent({
        compactionId: 'cmp-1',
        lifecycleId: 'life-1',
        candidateSeq: 2,
        throughSeq: 1,
        instruction: '整理历史',
      }),
      compactionSummaryEvent({ text: '完整摘要', replacesThroughSeq: 1 }),
      compactionFinishedEvent({ compactionId: 'cmp-1', outcome: 'completed', summarySeq: 3 }),
      { type: 'run.settled', runId: 'r1', status: 'ok', usage: usageOf(1), steps: 1 },
    ];
    const neutral = [
      ['other', COMPACTION_STARTED_EVENT],
      ['other', COMPACTION_SUMMARY_EVENT],
      ['other', COMPACTION_FINISHED_EVENT],
    ];
    const neutralOf = (entries: SessionReplay['runs'][number]['entries'] | undefined) =>
      entries?.map((entry) =>
        entry.kind === 'other' ? [entry.kind, entry.extType] : [entry.kind],
      );
    try {
      await platformWithHost(
        async (host) => {
          await openWorkspace(host);
          await writeSession(host, 'w1', 'empty-catalog-context-replay', events);

          const replayed = resultOf<ReplayResult>(
            await replay(host, { sessionId: 'empty-catalog-context-replay' }),
          );
          expect(neutralOf(replayed.replay.runs[0]?.entries)).toEqual(neutral);
        },
        { pluginCatalog: [] },
      );

      await platformWithHost(
        async (host) => {
          await openWorkspace(host);
          await writeSession(host, 'w1', 'context-replay', events);

          const active = resultOf<ReplayResult>(
            await replay(host, { sessionId: 'context-replay' }),
          );
          const owned = active.replay.runs[0]?.entries ?? [];
          expect(owned.map((entry) => entry.kind)).toEqual(['presented', 'presented', 'presented']);
          // owner 由平台按注册者填写；诊断页说明一行取「标题 · 摘要 · 状态」，正文取文本块。
          expect(
            owned.map((entry) =>
              entry.kind === 'presented'
                ? [entry.owner, entry.display.tag, entry.display.title, entry.display.summary]
                : [],
            ),
          ).toEqual([
            [
              pluginKeyOf('@topos/plugin-context'),
              '压缩过程',
              '开始',
              '折叠第 1 条及之前的对话（原定第 2 条，为不切断工具调用而回退）',
            ],
            [
              pluginKeyOf('@topos/plugin-context'),
              '压缩摘要',
              '取代了第 1 条之前的对话',
              '完整摘要',
            ],
            [pluginKeyOf('@topos/plugin-context'), '压缩过程', '结束', '完成'],
          ]);

          await contextPlugins.host.revoke();
          const revoked = resultOf<ReplayResult>(
            await replay(host, { sessionId: 'context-replay' }),
          );
          expect(neutralOf(revoked.replay.runs[0]?.entries)).toEqual(neutral);
        },
        {
          pluginCatalog: contextPlugins.host.catalog,
          pluginContributions: contextPlugins.host.registry,
        },
      );
    } finally {
      await contextPlugins.dispose();
    }
  });

  it('Work 回放只在 owner 活动时按 owner 解释，空 catalog 与撤销后降为通用条目', async () => {
    const workPlugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-work']));
    const events = [
      { type: 'run.model', runId: 'r1', model: 'demo' },
      { type: 'work.injected', text: '当前工作项', workIds: ['work-1', 'work-2'] },
      { type: 'run.settled', runId: 'r1', status: 'ok', usage: usageOf(1), steps: 1 },
    ] as const satisfies readonly SessionEvent[];
    try {
      await platformWithHost(
        async (host) => {
          await openWorkspace(host);
          await writeSession(host, 'w1', 'work-empty', events);
          const empty = resultOf<ReplayResult>(await replay(host, { sessionId: 'work-empty' }));
          expect(empty.replay.runs[0]?.entries).toEqual([
            { kind: 'other', seq: 2, eventType: 'work.injected' },
          ]);
        },
        { pluginCatalog: [] },
      );

      await platformWithHost(
        async (host) => {
          await openWorkspace(host);
          await writeSession(host, 'w1', 'work-replay', events);

          const active = resultOf<ReplayResult>(await replay(host, { sessionId: 'work-replay' }));
          expect(active.replay.runs[0]?.entries).toEqual([
            {
              kind: 'work',
              seq: 2,
              text: '当前工作项',
              workIds: ['work-1', 'work-2'],
            },
          ]);

          await workPlugins.host.revoke();
          const revoked = resultOf<ReplayResult>(await replay(host, { sessionId: 'work-replay' }));
          expect(revoked.replay.runs[0]?.entries).toEqual([
            { kind: 'other', seq: 2, eventType: 'work.injected' },
          ]);
        },
        {
          pluginCatalog: workPlugins.host.catalog,
          pluginContributions: workPlugins.host.registry,
        },
      );
    } finally {
      await workPlugins.dispose();
    }
  });

  it('新会话经真实宿主运行链持久化时间事实，历史日志保持缺失', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('fresh', 'w1');
        await waitForSettledRun(host, 'fresh');

        const workspace = await host.workspaceOf('w1');
        const fresh = await openSessionLog({
          store: workspace.events,
          sessionId: 'fresh',
        }).records();
        const freshAssistant = fresh.find((record) => record.value.type === 'assistant.message');
        const freshUser = fresh.find((record) => record.value.type === 'user.message');
        expect({
          assistantAt: freshAssistant?.value.at,
          assistantDuration: freshAssistant?.value.durationMs,
          userAt: freshUser?.value.at,
        }).toEqual({
          assistantAt: expect.any(Number),
          assistantDuration: expect.any(Number),
          userAt: expect.any(Number),
        });

        await writeSession(host, 'w1', 'historical', [
          { type: 'run.model', runId: 'old-run', model: 'demo' },
          { type: 'assistant.message', text: '旧记录' },
          {
            type: 'run.settled',
            runId: 'old-run',
            status: 'ok',
            usage: usageOf(1),
            steps: 1,
          },
        ]);
        const historical = resultOf<ReplayResult>(await replay(host, { sessionId: 'historical' }));
        const oldAssistant = historical.replay.runs[0]?.entries.find(
          (entry) => entry.kind === 'assistant',
        );
        expect(oldAssistant).toMatchObject({ kind: 'assistant' });
        expect(oldAssistant?.at).toBeUndefined();
        expect(oldAssistant?.durationMs).toBeUndefined();
      },
      { transport: sayingTransport() },
    );
  });

  it('一条会话摊成它的每一次运行，收场与失败码都在', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', [...okRun('r1', 100), ...failedRun('r2')]);

      const result = resultOf<ReplayResult>(await replay(host, { sessionId: 's1' }));

      expect({
        sessionId: result.sessionId,
        workspaceId: result.workspaceId,
        runIds: result.replay.runs.map((one) => one.runId),
        statuses: result.replay.runs.map((one) => one.status),
        errorCodes: result.replay.runs.map((one) => one.errorCode),
        inputs: result.replay.runs.map((one) => one.tokens?.inputTokens),
        turns: result.replay.runs.map((one) => one.turns),
        durations: result.replay.runs.map((one) => one.durationMs),
      }).toEqual({
        sessionId: 's1',
        workspaceId: 'w1',
        runIds: ['r1', 'r2'],
        statuses: ['ok', 'error'],
        errorCodes: [undefined, 'TOOL_EXECUTION_IMPOSSIBLE'],
        inputs: [100, 5],
        turns: [1, 1],
        durations: [1_234, 1_234],
      });
    });
  });

  it('组合根把扩展层的最小化投影器显式递给回放，记忆正文可渐进披露', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const memoryText = '发布之前先核对迁移脚本';
      await writeSession(host, 'w1', 's1', [
        { type: 'run.model', runId: 'r1', model: 'demo' },
        memoryContextEvent({
          text: `<topos-memory-context>${memoryText}</topos-memory-context>`,
          query: '怎么发布',
          runId: 'r1',
          turnId: 'r1:0',
          records: [
            {
              id: 'memory-1',
              revision: 1,
              scope: 'workspace',
              recall: 'relevant',
              text: memoryText,
              source: 'user',
              reasons: ['lexical'],
            },
          ],
          budget: { limitTokens: 512, usedTokens: 20, truncated: false },
          fallback: [],
        }),
        { type: 'run.settled', runId: 'r1', status: 'ok', usage: usageOf(1), steps: 1 },
      ]);

      const result = resultOf<ReplayResult>(await replay(host, { sessionId: 's1' }));
      const entry = result.replay.runs[0]?.entries.find(
        (candidate) => candidate.kind === 'other' && candidate.extType === MEMORY_CONTEXT_EVENT,
      );

      expect(entry).toMatchObject({ extType: MEMORY_CONTEXT_EVENT });
      expect(entry?.kind === 'other' ? entry.extensionPayload : undefined).toEqual({
        records: [{ text: memoryText }],
        degraded: false,
      });
    });
  });

  it('工具失败的那一条带着结构化错误码，归因据它分流而不是解析文案', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', failedRun('r2'));

      const result = resultOf<ReplayResult>(await replay(host, { sessionId: 's1' }));
      const calls = (result.replay.runs[0]?.entries ?? []).flatMap((entry) =>
        entry.kind === 'assistant' ? entry.toolCalls : [],
      );

      expect(calls.map((call) => [call.name, call.outcome, call.code])).toEqual([
        ['Bash', 'error', 'launch-failed'],
      ]);
    });
  });

  /**
   * **「日志坏了」不是「这个会话什么都没有」**（与 `runInspect` 一字不差的理由）。
   *
   * 走容错的 `readSessionRecords` 的话，读失败会变成 `[]`，于是这条 RPC 会**成功**
   * 返回一份空回放——用户点的就是这一条会话，而界面会告诉他它是空的。
   *
   * 「一个坏会话不该让整份统计消失」这条理由在这条路上不适用：没有别的会话会被连坐。
   */
  it('日志读不出来时如实抛错，绝不成功返回一份空回放', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', okRun('r1', 100));
      await corruptSession(host, 'w1', 's1');

      const response = await replay(host, { sessionId: 's1' });

      expect('error' in response).toBe(true);
    });
  });

  it('工作区可以显式指定，与"当前选中哪个"无关', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await openWorkspace(host, 'w2');
      await writeSession(host, 'w1', 's1', okRun('r1', 100));
      host.selectWorkspace('w2');

      const result = resultOf<ReplayResult>(
        await replay(host, { sessionId: 's1', workspaceId: 'w1' }),
      );

      expect(result.replay.runs.map((one) => one.runId)).toEqual(['r1']);
    });
  });

  /**
   * **重开桌面之后，历史会话仍然选得到**（tasks.md 那条已知口子的正面用例）。
   *
   * 诊断页的失败清单来自客户端自己维护的运行台账，喂料是帧流——于是重开桌面就是空的，
   * 而盘上的日志仍在。这条用例走的正是那个场景：**换一个全新的宿主实例**（内存里
   * 一条会话都没有），只有盘上的字节。`session.list` 列得出它，`session.replay`
   * 折得出那次失败运行与它的错误码，于是入口不再依赖"这次连上之后见过"。
   */
  it('换一个宿主实例：盘上的会话仍列得出来、也回放得出来', async () => {
    // 「重开」用的是**同一个 home 上新建一个 `ToposHost`**：会话表是纯内存的，
    // 新实例的内存里一条都没有，这与重启进程是同一个状态（沿用 `restart-restore` 的做法）。
    const home = await tempHome();
    const first = new ToposHost({ home, homedir: home, env: {} });
    try {
      await openWorkspace(first, 'w1');
      await writeSession(first, 'w1', 's1', failedRun('r2'));
    } finally {
      first.dispose();
    }

    const second = new ToposHost({ home, homedir: home, env: {} });
    try {
      second.selectWorkspace('w1');
      expect(second.sessions.list()).toEqual([]);

      const listed = resultOf<readonly HostSession[]>(
        await dispatchControl(second, {
          jsonrpc: '2.0',
          id: 1,
          method: 'session.list',
          params: { workspaceId: 'w1' },
        }),
      );
      expect(listed.map((one) => one.sessionId)).toContain('s1');

      const result = resultOf<ReplayResult>(
        await replay(second, { sessionId: 's1', workspaceId: 'w1' }),
      );
      expect(result.replay.runs.map((one) => one.errorCode)).toEqual(['TOOL_EXECUTION_IMPOSSIBLE']);
    } finally {
      second.dispose();
    }
  });

  /**
   * **派生会话直接就能回放，这条 RPC 一个字都不用改。**
   *
   * 这一条守的是一个**复用决定**：界面上那个「查看子代理执行记录」的入口读的就是
   * 这条方法，落点是 `childSessionIdOf(父会话, 子代理)`。它成立的前提是
   * `session.replay` 对派生会话**没有任何特殊处理**——`sessionReplay` 只按标识读那份
   * 日志再折叠，而 `isDerivedSessionId` 那道过滤只长在 `session.list` 与统计遍历上。
   *
   * 没有这条用例，那个前提只是一次代码阅读的结论：哪天有人顺手在这条路上也加一道
   * 「派生的不给看」（`session.list` 那道正是这么来的，理由还完全正当），界面上那个
   * 入口会安静地变成一句错误，而 app 那一侧的用例全绿——它们喂的是替身。
   */
  it('子代理那条派生会话，用它自己的标识就回放得出来', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const childId = childSessionIdOf('s1', 'sa-9');
      await writeSession(host, 'w1', 's1', okRun('r1', 100));
      await writeSession(host, 'w1', childId, okRun('r1-sub-sa-9', 7));

      const result = resultOf<ReplayResult>(await replay(host, { sessionId: childId }));

      // 回的是**子代理自己那次运行**，不是父会话那一次——两者的 runId 与用量都不同。
      expect({
        sessionId: result.sessionId,
        runIds: result.replay.runs.map((one) => one.runId),
        inputs: result.replay.runs.map((one) => one.tokens?.inputTokens),
      }).toEqual({
        sessionId: childId,
        runIds: ['r1-sub-sa-9'],
        inputs: [7],
      });
    });
  });

  /**
   * **没派过子代理时是一份空回放，不是一条错误。**
   *
   * 界面据此把「这个子代理还没留下记录」与「日志坏了」分成两句话说，而两者的下一步
   * 完全不同。合成一句的话，用户在子代理刚起来的那一两秒里会读到一条读取失败。
   */
  it('落点上一条日志都没有时给空回放，界面据此说"还没有记录"', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await writeSession(host, 'w1', 's1', okRun('r1', 100));

      const result = resultOf<ReplayResult>(
        await replay(host, { sessionId: childSessionIdOf('s1', 'never-started') }),
      );

      expect({ events: result.replay.events, runs: result.replay.runs.length }).toEqual({
        events: 0,
        runs: 0,
      });
    });
  });
});

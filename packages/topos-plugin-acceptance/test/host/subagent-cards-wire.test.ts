/**
 * 子代理卡的**生产 Wire**（硬切 C5，design §23.9 / §23.10）：真实 catalog 激活子代理与工作项插件 →
 * 真实 Host 跑一轮 `subagent_start`（用户在确认题上同意）→ 子会话真的跑完 → 线上只有 owner 的两张
 * 键控卡（开始、收尾），App 转录把它画成一张通用卡、吸收派出它的那张工具卡；报告落进父会话日志，
 * 插件撤销后回放只读封存的历史卡。
 *
 * 平台这一侧一个子代理的词都不认：卡、活动摘要、执行记录入口都是插件命名空间下的通用描述符。
 */
import { describe, expect, it } from 'vitest';

import { openSessionLog } from '@topos/core';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import {
  parseDerivedSessionId,
  parseServerFrame,
  runScopedReplayFrameOf,
  type ServerFrame,
} from '@topos/core/protocol';
import { applyFrame, emptyTranscript, surfaceRows } from '@topos/app/transcript';
import {
  SUBAGENT_CARD_EVENT,
  SUBAGENT_DISPATCH_CHOICES,
  SUBAGENT_PLUGIN_ID,
  SUBAGENT_REPORT_EVENT,
  SUBAGENT_TOOL_CARD_EVENT,
} from '@topos/plugin-subagent';

import { deliverEnvelope } from '@/envelope.js';
import { replayHistoryInto } from '@/history-replay.js';
import { statsOverview } from '@/observability-rpc.js';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'subagent-cards';
const CALL_ID = 'dispatch-call';
const WAIT_ID = 'wait-call';
/** 预制包里一位派得动的成员。 */
const EXPERT = 'requirement-analyst';
const TASK = '把结算模块读一遍，只回一句结论';
const CONCLUSION = '退款路径有一处重复扣款。';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 派出那次工具结果里的子代理标识（模型据此点名等待）。 */
function dispatchedIdOf(request: TransportRequest): string | undefined {
  return /#([0-9a-zA-Z_-]+)（/u.exec(JSON.stringify(request.messages))?.[1];
}

/**
 * 父代理第一轮派出去、第二轮点名等它、之后收尾；子会话（最后一条用户消息就是任务说明）交回结论。
 */
function createTransport(): ModelTransport {
  let dispatched = false;
  let waited = false;
  return {
    id: 'subagent-cards',
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      yield { type: 'message_start', messageId: `m${String(Math.random())}` };
      if (JSON.stringify(request.messages).includes(TASK) && !isParent(request)) {
        yield { type: 'text_delta', text: CONCLUSION };
        yield { type: 'stop', reason: 'end_turn' };
      } else if (!dispatched) {
        dispatched = true;
        yield { type: 'tool_call_start', callId: CALL_ID, name: 'subagent_start' };
        yield {
          type: 'tool_call_input_delta',
          callId: CALL_ID,
          partialJson: JSON.stringify({ expert: EXPERT, task: TASK }),
        };
        yield { type: 'tool_call_end', callId: CALL_ID };
        yield { type: 'stop', reason: 'tool_use' };
      } else if (!waited) {
        waited = true;
        yield { type: 'tool_call_start', callId: WAIT_ID, name: 'subagent_wait' };
        yield {
          type: 'tool_call_input_delta',
          callId: WAIT_ID,
          partialJson: JSON.stringify({ id: dispatchedIdOf(request) }),
        };
        yield { type: 'tool_call_end', callId: WAIT_ID };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '派出去了' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 父会话的请求里有用户最初那句话；子会话只看得到任务说明。 */
function isParent(request: TransportRequest): boolean {
  return JSON.stringify(request.messages).includes('查一下结算模块');
}

function framesOf(envelopes: readonly AgentEnvelope[]): readonly ServerFrame[] {
  return envelopes
    .flatMap((envelope): readonly unknown[] => {
      if (envelope.type === 'frame') {
        return [envelope.frame];
      }
      return envelope.type === 'frames' ? envelope.frames : [];
    })
    .flatMap((value) => {
      const decoded = parseServerFrame(value);
      return decoded.ok ? [decoded.frame] : [];
    });
}

async function runDispatch(host: ToposHost, seen: AgentEnvelope[]): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let running = false;
    const listener = (envelope: AgentEnvelope): void => {
      seen.push(envelope);
      if (envelope.type === 'status' && envelope.phase === 'running') {
        running = true;
      }
      const frame = (envelope.type === 'frame' ? envelope.frame : undefined) as
        { kind?: string; id?: string } | undefined;
      if (frame?.kind === 'request' && frame.id !== undefined) {
        const requestId = frame.id;
        // 请求帧先发、等待槽后挂：排到下一个微任务再答，不靠墙钟。
        queueMicrotask(() => {
          host.answerRequest(SESSION_ID, requestId, {
            type: 'input',
            outcome: 'answered',
            choiceId: SUBAGENT_DISPATCH_CHOICES.yes,
          });
        });
      }
      if (running && envelope.type === 'status' && envelope.phase === 'idle') {
        stop();
        resolve();
      }
      if (running && envelope.type === 'status' && envelope.phase === 'error') {
        stop();
        reject(new Error('子代理卡纵切运行失败。'));
      }
    };
    const stop = host.onEnvelope(listener);
    host.attach(listener, SESSION_ID);
    void host.submit(SESSION_ID, '查一下结算模块', 'workspace-write');
  });
}

function cardsOf(frames: readonly ServerFrame[], type: string): readonly Record<string, unknown>[] {
  return frames.flatMap((frame) => {
    if (frame.kind !== 'event') {
      return [];
    }
    // 实时帧直接读取；历史描述符先按生产转录相同契约解开运行作用域信封。
    const event = runScopedReplayFrameOf(frame.event)?.event ?? frame.event;
    return event.type === '$unknown' && event.unknownType === type
      ? [(event.payload as { readonly display: Record<string, unknown> }).display]
      : [];
  });
}

describe('子代理卡的生产 Wire', () => {
  it('实时两张键控卡吸收派发工具卡；报告落盘后撤销插件，回放只读封存的历史卡', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-work', '@topos/plugin-subagent']),
    );
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const seen: AgentEnvelope[] = [];
          await runDispatch(host, seen);
          const frames = framesOf(seen);

          // 线上只有 owner 的卡：开始一张、收尾一张，同一个键，吸收同一次派发调用。
          const live = cardsOf(frames, SUBAGENT_CARD_EVENT);
          expect(
            live.map((card) => [
              (card.activity as { status?: string } | undefined)?.status,
              card.absorbsToolCallId,
            ]),
          ).toEqual([
            ['running', CALL_ID],
            ['done', CALL_ID],
          ]);
          expect(new Set(live.map((card) => card.key)).size).toBe(1);
          expect(
            frames.some(
              (frame) => frame.kind === 'event' && frame.event.type.startsWith('subagent.'),
            ),
          ).toBe(false);

          // App 转录：一张通用卡，派发那张工具卡被同 owner 吸收；执行记录入口指向当前会话的派生会话。
          const rows = surfaceRows(frames.reduce(applyFrame, emptyTranscript()).rows);
          expect(rows.some((row) => row.kind === 'tool' && row.callId === CALL_ID)).toBe(false);
          const card = rows.find((row) => row.kind === 'view' && row.absorbs?.callId === CALL_ID);
          expect(card?.pluginOwner).toBe(SUBAGENT_PLUGIN_ID);
          expect(card?.view).toMatchObject({
            avatarSeed: EXPERT,
            summary: CONCLUSION,
            state: '已完成',
          });
          // 等待那张工具卡由同 owner 的同键吸收卡接替：摘要是被等那一名的称呼，正文先入参后结果。
          // 派出那张吸收卡只落日志（实时链上已由上面那张卡吸收）。
          expect(
            cardsOf(frames, SUBAGENT_TOOL_CARD_EVENT).map((one) => one.absorbsToolCallId),
          ).toEqual([WAIT_ID]);
          expect(rows.some((row) => row.kind === 'tool' && row.callId === WAIT_ID)).toBe(false);
          const waitCard = rows.find(
            (row) => row.kind === 'view' && row.absorbs?.callId === WAIT_ID,
          );
          expect(waitCard?.pluginOwner).toBe(SUBAGENT_PLUGIN_ID);
          expect(waitCard?.view?.summary).toBe(card?.view?.title);
          expect(waitCard?.view?.blocks.map((block) => block.kind)).toEqual(['text', 'text']);
          const entry = card?.view?.blocks.find((block) => block.kind === 'derived-session');
          expect(
            entry?.kind === 'derived-session' ? parseDerivedSessionId(entry.sessionId) : undefined,
          ).toMatchObject({ parentId: SESSION_ID });

          // 报告进了父会话日志：作证与计量随事件封存。
          const workspace = await host.workspaceOf('w1');
          const reports = (
            await openSessionLog({ store: workspace.events, sessionId: SESSION_ID }).records()
          ).flatMap(({ value }) =>
            value.type === 'extension' && value.extType === SUBAGENT_REPORT_EVENT ? [value] : [],
          );
          expect(reports).toHaveLength(1);
          expect(parseDerivedSessionId(reports[0]?.derivedSessionId ?? '')?.parentId).toBe(
            SESSION_ID,
          );
          expect(reports[0]?.metric).toEqual({ key: 'expert-dispatch', label: EXPERT });

          // 资料页计量卡：宿主按目录配上 owner 登记的标题，次数与标签从日志折出。
          const overview = await statsOverview(host);
          expect(overview.metrics.filter((panel) => panel.pluginId === SUBAGENT_PLUGIN_ID)).toEqual(
            [
              {
                pluginId: SUBAGENT_PLUGIN_ID,
                key: 'expert-dispatch',
                title: expect.any(String),
                count: 1,
                labels: { [EXPERT]: 1 },
              },
            ],
          );

          // 撤销插件后回放：历史卡由封存描述符还原，不问在线插件。
          await plugins.host.revoke();
          const replayed: unknown[] = [];
          await replayHistoryInto({
            workspace,
            sessionId: SESSION_ID,
            emit: (envelope) => deliverEnvelope((wire) => replayed.push(wire), envelope),
          });
          const replayFrames = framesOf(replayed as AgentEnvelope[]);
          const history = cardsOf(replayFrames, SUBAGENT_REPORT_EVENT);
          // 回放里实时卡不在：派出与等待两张工具卡都由封存的吸收卡接替，不问在线插件。
          const replayRows = surfaceRows(replayFrames.reduce(applyFrame, emptyTranscript()).rows);
          for (const callId of [CALL_ID, WAIT_ID]) {
            expect(replayRows.some((row) => row.kind === 'tool' && row.callId === callId)).toBe(
              false,
            );
            expect(
              replayRows.find((row) => row.kind === 'view' && row.absorbs?.callId === callId)
                ?.pluginOwner,
            ).toBe(SUBAGENT_PLUGIN_ID);
          }
          expect(history).toHaveLength(1);
          expect(history[0]).toMatchObject({
            avatar: { seed: EXPERT },
            state: '已完成',
            status: 'done',
          });
          expect(history[0]?.activity).toBeUndefined();
        },
        {
          transport: createTransport(),
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});

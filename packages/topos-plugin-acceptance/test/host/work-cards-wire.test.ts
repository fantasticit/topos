/**
 * 工作项清单卡与活动行的**生产 Wire**（硬切 C4，design §23.9）：真实 catalog 激活工作项插件 →
 * 真实 Host 跑一轮 `work_create` → 线上出现 owner 的键控描述符帧 → App 的转录折叠把它画成
 * 一张带条目标记的通用卡；工作项工具卡的摘要来自 manifest 声明的规格（U4）。
 *
 * 平台这一侧一个工作项的词都不认：卡与活动行都是插件命名空间下的通用描述符。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { parseServerFrame, type ServerFrame } from '@topos/core/protocol';
import { parsePluginEventType } from '@topos/plugin-contract';
import { WORK_ACTIVITY_EVENT, WORK_CARD_EVENT } from '@topos/plugin-work';
import { applyFrame, emptyTranscript } from '@topos/app/transcript';

import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { startOfficialPluginRuntimeFixture } from '../fixtures/official-plugin-runtime.js';

const SESSION_ID = 'work-cards';
const CALL_ID = 'work-create-call';
const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const INPUT = JSON.stringify({ id: 'w1', title: '把校验器修好', scope: 'session' });

/** 模型每一轮做什么：调一件工作项工具、说完收尾，或挂起直到运行被停止。 */
type Turn =
  | {
      readonly kind: 'tool';
      readonly name: string;
      readonly input: string;
      readonly callId: string;
    }
  | { readonly kind: 'end' }
  | { readonly kind: 'hang'; readonly onHang: () => void };

const CREATE: Turn = { kind: 'tool', name: 'work_create', input: INPUT, callId: CALL_ID };
const START: Turn = {
  kind: 'tool',
  name: 'work_update',
  input: JSON.stringify({ id: 'w1', status: 'in_progress' }),
  callId: 'work-start-call',
};
const END: Turn = { kind: 'end' };

/** 永不结束的一次模型调用：运行只能被停止。主循环与中止信号赛跑，不等这个流。 */
function forever(): Promise<void> {
  return new Promise<void>(() => undefined);
}

function createTransport(turns: readonly Turn[] = [CREATE, END]): ModelTransport {
  let index = 0;
  return {
    id: 'work-cards',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const turn = turns[Math.min(index, turns.length - 1)] ?? END;
      index += 1;
      yield { type: 'message_start', messageId: `m${String(index)}` };
      if (turn.kind === 'tool') {
        yield { type: 'tool_call_start', callId: turn.callId, name: turn.name };
        yield { type: 'tool_call_input_delta', callId: turn.callId, partialJson: turn.input };
        yield { type: 'tool_call_end', callId: turn.callId };
        yield { type: 'stop', reason: 'tool_use' };
      } else if (turn.kind === 'hang') {
        turn.onHang();
        await forever();
        return;
      } else {
        yield { type: 'text_delta', text: '建好了' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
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

async function runToIdle(host: ToposHost, seen: AgentEnvelope[]): Promise<void> {
  let running = false;
  let resolveDone!: () => void;
  let rejectDone!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  const listener = (envelope: AgentEnvelope): void => {
    seen.push(envelope);
    if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      resolveDone();
    } else if (running && envelope.phase === 'error') {
      rejectDone(new Error('工作项清单卡纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  try {
    host.attach(listener, SESSION_ID);
    await host.submit(SESSION_ID, '建一项', 'workspace-write');
    await done;
  } finally {
    stop();
  }
}

function displaysOf(frames: readonly ServerFrame[], type: string): readonly unknown[] {
  return frames.flatMap((frame) =>
    frame.kind === 'event' && frame.event.type === '$unknown' && frame.event.unknownType === type
      ? [(frame.event.payload as { readonly display: unknown }).display]
      : [],
  );
}

describe('工作项清单卡与活动行的生产 Wire', () => {
  it('真实运行发出键控清单卡与活动行，App 转录画成带标记的通用卡', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-work']));
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          const seen: AgentEnvelope[] = [];
          await runToIdle(host, seen);
          const frames = framesOf(seen);

          expect(parsePluginEventType(WORK_CARD_EVENT)?.pluginId).toBe('@topos/plugin-work');
          expect(displaysOf(frames, WORK_ACTIVITY_EVENT)).toContainEqual(
            expect.objectContaining({
              key: 'item:w1',
              placement: 'activity',
              correlation: { key: 'w1' },
              activity: { kindLabel: '工作项', status: 'pending', statusLabel: '待办' },
            }),
          );

          const transcript = frames.reduce(applyFrame, emptyTranscript());
          const card = transcript.rows.find(
            (row) =>
              row.kind === 'view' &&
              row.view?.placement !== 'activity' &&
              row.viewKey?.startsWith('run:'),
          );
          expect(card?.pluginOwner).toBe('@topos/plugin-work');
          // 只剩一项待办、没有一项在执行：卡头不转，用静态清单图标（用户 2026-10-30 裁决）。
          expect(card?.view).toMatchObject({
            title: '任务列表',
            state: '0/1',
            icon: 'list-checks',
          });
          const block = card?.view?.blocks[0];
          expect(block?.kind === 'items' ? block.items : []).toEqual([
            expect.objectContaining({ label: '把校验器修好', mark: 'pending', key: 'item:w1' }),
          ]);
          // 只喂活动面板的那一行不上屏（转录只认卡）。
          expect(
            transcript.rows.filter(
              (row) => row.kind === 'view' && row.view?.placement === 'activity',
            ),
          ).toHaveLength(1);
          // 工具卡的摘要来自 owner 在 manifest 里声明的规格（取入参顶层的 `title`）。
          expect(transcript.rows.find((row) => row.callId === CALL_ID)?.summary).toBe(
            '把校验器修好',
          );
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

interface CardView {
  readonly icon?: string;
  readonly blocks: readonly { readonly kind: string; readonly items?: readonly unknown[] }[];
}

/** 真实 Host 跑完一轮（或被停止）之后，App 转录折叠出的那张清单卡。 */
async function cardAfterRun(turns: (stop: () => void) => readonly Turn[]): Promise<{
  readonly card: CardView;
  readonly status: unknown;
  readonly activity: unknown;
}> {
  const plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-work']));
  let stopRun: () => void = () => undefined;
  const transport = createTransport(turns(() => stopRun()));
  let view: CardView | undefined;
  let status: unknown;
  let activity: unknown;
  try {
    await withHost(
      async (host) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession(SESSION_ID, 'w1');
        stopRun = () => {
          host.interruptSession(SESSION_ID);
        };
        const seen: AgentEnvelope[] = [];
        await runToIdle(host, seen);
        const frames = framesOf(seen);
        const finished = frames.find(
          (frame) => frame.kind === 'event' && frame.event.type === 'run.finished',
        );
        status =
          finished?.kind === 'event' && finished.event.type === 'run.finished'
            ? finished.event.status
            : undefined;
        activity = lastActivityOf(frames, 'item:w1');
        const transcript = frames.reduce(applyFrame, emptyTranscript());
        view = transcript.rows.find(
          (row) =>
            row.kind === 'view' &&
            row.view?.placement !== 'activity' &&
            row.viewKey?.startsWith('run:'),
        )?.view as CardView | undefined;
      },
      {
        transport,
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );
  } finally {
    await plugins.dispose();
  }
  if (view === undefined) {
    throw new Error('转录里没有清单卡');
  }
  return { card: view, status, activity };
}

/** 线上最后一帧那一行活动（活动面板据它画「谁在干、到哪了」）。 */
function lastActivityOf(frames: readonly ServerFrame[], key: string): unknown {
  return displaysOf(frames, WORK_ACTIVITY_EVENT)
    .filter((display) => (display as { readonly key?: unknown }).key === key)
    .map((display) => (display as { readonly activity?: unknown }).activity)
    .at(-1);
}

/** 活动面板与清单卡同一判据（裁决 5）：停在进行中没人在做 → 静态待办图形、「已中断」。 */
const INTERRUPTED_ROW = expect.objectContaining({ status: 'pending', statusLabel: '已中断' });

describe('运行收场后清单卡停转（用户 2026-10-30 裁决）', () => {
  it('正常结束时停在进行中的本会话项：收场重发的帧到达界面，卡头与条目都不转', async () => {
    const { card, status, activity } = await cardAfterRun(() => [CREATE, START, END]);

    expect(status).toBe('ok');
    expect(activity).toEqual(INTERRUPTED_ROW);
    expect(card.icon).toBe('list-checks');
    expect(card.blocks[0]?.items).toEqual([
      expect.objectContaining({ key: 'item:w1', mark: 'pending', state: '已中断' }),
    ]);
  });

  it('用户手动停止时停在进行中的本会话项：卡头与条目都不转', async () => {
    const { card, status, activity } = await cardAfterRun((stop) => [
      CREATE,
      START,
      { kind: 'hang', onHang: stop },
    ]);

    expect(status).toBe('interrupted');
    expect(activity).toEqual(INTERRUPTED_ROW);
    expect(card.icon).toBe('list-checks');
    expect(card.blocks[0]?.items).toEqual([
      expect.objectContaining({ key: 'item:w1', mark: 'pending', state: '已中断' }),
    ]);
  });
});

/** 同一个监听者跟着这条会话跑若干轮：每一轮等它从运行中回到空闲。 */
function watchSession(host: ToposHost): {
  readonly seen: AgentEnvelope[];
  turn(text: string): Promise<void>;
  stop(): void;
} {
  const seen: AgentEnvelope[] = [];
  let running = false;
  let settle: { resolve: () => void; reject: (error: unknown) => void } | undefined;
  const listener = (envelope: AgentEnvelope): void => {
    seen.push(envelope);
    if (envelope.type !== 'status' || envelope.sessionId !== SESSION_ID) {
      return;
    }
    if (envelope.phase === 'running') {
      running = true;
    } else if (running && envelope.phase === 'idle') {
      running = false;
      settle?.resolve();
    } else if (running && envelope.phase === 'error') {
      running = false;
      settle?.reject(new Error('工作项清单卡纵切运行失败。'));
    }
  };
  const stop = host.onEnvelope(listener);
  host.attach(listener, SESSION_ID);
  return {
    seen,
    async turn(text) {
      const done = new Promise<void>((resolve, reject) => {
        settle = { resolve, reject };
      });
      await host.submit(SESSION_ID, text, 'workspace-write');
      await done;
    },
    stop,
  };
}

/** App 转录折叠出的全部清单卡（不含只喂活动面板的那些）。 */
function taskCardsOf(frames: readonly ServerFrame[]): readonly CardView[] {
  return frames
    .reduce(applyFrame, emptyTranscript())
    .rows.filter(
      (row) =>
        row.kind === 'view' &&
        row.view?.placement !== 'activity' &&
        row.viewKey?.startsWith('run:'),
    )
    .map((row) => row.view as CardView);
}

function cardIconsOf(frames: readonly ServerFrame[]): readonly unknown[] {
  return displaysOf(frames, WORK_CARD_EVENT).map(
    (display) => (display as { readonly icon?: unknown }).icon,
  );
}

describe('新一轮起跑即重算（用户 2026-10-30 裁决 6）', () => {
  it('上一轮收场后停在进行中，新一轮起跑、尚未动工作项：真实 Host 送到界面的卡头与活动行已重新转', async () => {
    const plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-work']));
    let stopRun: () => void = () => undefined;
    // 第二轮模型一开口就挂起、随即被用户停止：这一轮从头到尾没碰过工作项。
    const transport = createTransport([
      CREATE,
      START,
      END,
      { kind: 'hang', onHang: () => stopRun() },
    ]);
    try {
      await withHost(
        async (host) => {
          await provisionModel(host);
          await openWorkspace(host);
          await host.createSession(SESSION_ID, 'w1');
          stopRun = () => {
            host.interruptSession(SESSION_ID);
          };
          const session = watchSession(host);
          try {
            await session.turn('建一项并开工');
            const firstRun = framesOf(session.seen).length;
            expect(cardIconsOf(framesOf(session.seen)).at(-1)).toBe('list-checks');

            await session.turn('接着做');
            const secondRun = framesOf(session.seen).slice(firstRun);

            expect(cardIconsOf(secondRun)).toContain('circle-notch');
            // 界面那一侧：第二轮 run.started 之前（模型尚未开口），App 转录折叠出的仍是同一张卡，卡头已在转。
            const all = framesOf(session.seen);
            const started = all.findIndex(
              (frame, index) =>
                index >= firstRun && frame.kind === 'event' && frame.event.type === 'run.started',
            );
            expect(started).toBeGreaterThan(-1);
            const before = taskCardsOf(all.slice(0, started + 1));
            expect(before.map((card) => card.icon)).toEqual(['circle-notch']);
            expect(
              displaysOf(secondRun, WORK_ACTIVITY_EVENT).map(
                (display) => (display as { readonly activity?: unknown }).activity,
              ),
            ).toContainEqual(expect.objectContaining({ status: 'running', statusLabel: '运行中' }));
            // 第二轮被停止：收场重发让它再停下来；整条会话仍只有那一张卡。
            expect(taskCardsOf(all).map((card) => card.icon)).toEqual(['list-checks']);
            expect(
              secondRun.some(
                (frame) => frame.kind === 'event' && frame.event.type === 'tool.started',
              ),
            ).toBe(false);
          } finally {
            session.stop();
          }
        },
        {
          transport,
          pluginCatalog: plugins.host.catalog,
          pluginContributions: plugins.host.registry,
        },
      );
    } finally {
      await plugins.dispose();
    }
  });
});

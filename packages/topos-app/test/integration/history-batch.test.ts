/**
 * **翻开一条历史会话，它该是画好的，不是正在重演的。**
 *
 * ## 用户报的现象
 *
 * 「历史任务较多的情况下，重启应用后打开页面，卡顿明显，任务列表在刷新，任务明细
 * 历史一直在回放，而且会弹窗 ask、然后自动关闭。」
 *
 * ## 根因
 *
 * 历史会话由宿主现投影成帧补给客户端（`history-replay.ts`），而它从前是**逐帧**发的：
 * 一帧一条信封、一条信封一次状态更新、一次状态更新一次重画。实测一个装了十一条会话
 * 的工作区，开场推来两千零六十五条——用户看到的于是不是"打开了一段历史"，而是"一段
 * 历史正在被重演"：对话一行一行长出来、任务列表跟着刷、当初那次 `ask_user` 的卡片
 * 闪一下又收起来。
 *
 * ## 修在哪
 *
 * 宿主把整段历史装进一条 `frames` 信封，客户端这一侧**一次折完、只重画一次**。
 * 帧本身一个字不改：内容、顺序、`replay` 标记全都照旧。
 *
 * ## 判据
 *
 * 主判据是**等价性**：一批帧折出来的状态，与同样这批帧逐条折出来的状态一模一样。
 * 它挡得住"批量那条路自己另写了一套折叠"这种回归，而断言某几行文字在不在挡不住。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ServerFrame } from '@topos/core/protocol';

import {
  applyEnvelope,
  emptyLive,
  upsertSession,
  type LiveState,
} from '@/app/composition/live-state.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

function eventFrame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'replay-s1', seq, ts: 0, kind: 'event', event } as unknown as ServerFrame;
}

function inputFrame(seq: number, id: string): ServerFrame {
  return {
    v: 2,
    runId: 'replay-s1',
    seq,
    ts: 0,
    kind: 'request',
    id,
    request: { type: 'input', prompt: '要继续吗' },
  } as unknown as ServerFrame;
}

/** 一条历史会话投影出来的典型帧序（照 `session/replay.ts` 的 `projectRecord`）。 */
const HISTORY: readonly ServerFrame[] = [
  eventFrame(1, {
    type: 'notice',
    level: 'info',
    code: 'topos.replay.user',
    message: '帮我改个 bug',
  }),
  eventFrame(2, { type: 'message.delta', channel: 'answer', text: '好的，', messageId: 'm1' }),
  eventFrame(3, { type: 'message.delta', channel: 'answer', text: '我看一下。', messageId: 'm1' }),
  eventFrame(4, { type: 'message.end', channel: 'answer', messageId: 'm1' }),
  eventFrame(5, { type: 'tool.started', callId: 'c1', kind: 'read', name: 'Read' }),
  eventFrame(6, { type: 'tool.finished', callId: 'c1', kind: 'read', name: 'Read', ok: true }),
  eventFrame(7, { type: 'run.finished', status: 'ok' }),
];

function seeded(): LiveState {
  return upsertSession(emptyLive(), {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'idle',
    pendingRequests: [],
  });
}

function oneByOne(frames: readonly ServerFrame[], replay: boolean): LiveState {
  return frames.reduce<LiveState>(
    (state, frame) =>
      applyEnvelope(state, {
        type: 'frame',
        sessionId: 's1',
        frame,
        ...(replay ? { replay: true } : {}),
      }),
    seeded(),
  );
}

function inOneGo(frames: readonly ServerFrame[]): LiveState {
  return applyEnvelope(seeded(), { type: 'frames', sessionId: 's1', frames, replay: true });
}

describe('一整段历史装在一条信封里', () => {
  it('折出来的状态与逐帧折一模一样——变的只是投递粒度，不是折叠规则', () => {
    expect(inOneGo(HISTORY)).toEqual(oneByOne(HISTORY, true));
  });

  it('转录里那几行照常在，顺序也照旧', () => {
    const rows = inOneGo(HISTORY).transcripts.s1?.rows ?? [];

    expect(rows.find((row) => row.role === 'user')?.text).toBe('帮我改个 bug');
    expect(rows.map((row) => row.text ?? '').join('')).toContain('好的，我看一下。');
  });

  /**
   * **回放标记跟着整批走。** 批量那一条要是漏了它，历史里那次 `ask_user` 会被当成
   * 还等着人作答，于是重开应用时一张答不进去也关不掉的卡摆在输入区——正是用户说的
   * 「弹窗 ask」。转录里的请求卡仍在，那是记录。
   */
  it('批里的 request 帧不进未决队列', () => {
    const state = inOneGo([...HISTORY, inputFrame(8, 'q1')]);

    expect(state.sessions[0]?.pendingRequests).toEqual([]);
  });

  /**
   * **白名单这一关是这条链上最容易断的一环。** `replay` 标记当初就是挂在宿主那半边、
   * 读在 reducer 那半边，中间被这个逐字段重建的函数整个丢掉，而两头各自的用例全绿。
   */
  it('过得了逐字段重建那一关——不然宿主发了、reducer 也认，中间没了', () => {
    const parsed = parseClientEnvelope({
      type: 'frames',
      sessionId: 's1',
      frames: [eventFrame(1, { type: 'message.delta', channel: 'answer', text: 'hi' })],
      replay: true,
    });

    expect(parsed?.type).toBe('frames');
    expect(applyEnvelope(seeded(), parsed as never).transcripts.s1?.rows.length).toBe(1);
  });

  it('帧列表不是数组就整条丢掉，不让它半截走下去', () => {
    expect(parseClientEnvelope({ type: 'frames', sessionId: 's1', frames: 'x' })).toBeUndefined();
  });
});

/*
 * **一整段历史要一遍折完，不能每帧把去重集合整份抄一遍。**
 *
 * 用户原话：「当一个任务对话历史较多时，会严重卡顿。」打开一条长会话时这一批帧在
 * 一次 reducer 调用里折完；从前每一帧都 `new Set(state.seen)`，N 帧就是 O(N²)——
 * 实测 11800 帧折 432ms、17700 帧折 976ms，且翻倍即 ×4。
 *
 * 判据数的是 `Set.prototype.add`：按规范 `new Set(iterable)` 对每个元素调一次它，
 * 所以整份抄一遍会直接反映在次数上。与墙钟无关。
 */
describe('一批帧的折叠代价', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function longHistory(count: number): ServerFrame[] {
    return Array.from({ length: count }, (_, index) =>
      eventFrame(index + 1, {
        type: 'message.delta',
        channel: 'answer',
        text: 'x',
        messageId: 'm1',
      }),
    );
  }

  it('去重集合的写入次数随帧数线性增长', () => {
    const frames = longHistory(2000);
    const add = vi.spyOn(Set.prototype, 'add');
    inOneGo(frames);
    expect(add.mock.calls.length).toBeLessThan(frames.length * 10);
  });

  it('不改动折叠之前那一份状态', () => {
    const before = seeded();
    const seenBefore = [...(before.transcripts.s1?.seen ?? [])];
    applyEnvelope(before, {
      type: 'frames',
      sessionId: 's1',
      frames: longHistory(50),
      replay: true,
    });
    expect([...(before.transcripts.s1?.seen ?? [])]).toEqual(seenBefore);
  });

  it('接着一批折过的状态再折，也不改动上一份', () => {
    const first = inOneGo(longHistory(50));
    const seenBefore = [...(first.transcripts.s1?.seen ?? [])];
    applyEnvelope(first, {
      type: 'frames',
      sessionId: 's1',
      frames: longHistory(80).slice(50),
      replay: true,
    });
    expect([...(first.transcripts.s1?.seen ?? [])]).toEqual(seenBefore);
  });
});

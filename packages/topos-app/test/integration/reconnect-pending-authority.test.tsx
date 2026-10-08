/**
 * **重开客户端之后，答过的审批不许再摆到人面前。**
 *
 * ## 用户报的现象
 *
 * 退出应用再打开，一条早就点过同意的审批又回来了：转录里那张卡重新写着「等你作答」，
 * 底部输入区也被它占住。用户一个字都没再发过。
 *
 * ## 根因（两层，缺一层都修不干净）
 *
 * 1. **未决队列是猜出来的。** 后台服务是常驻的（壳退出时刻意不带走它），重开界面走
 *    `attach` 补发内存帧那条路，而内存帧表从不清空——当初那次审批的 `request` 帧原样
 *    重放。界面此前凭"我收到过这一帧"入队，而真相在后台服务的 `RequestHub` 手里。
 *    现在它随 `attach` 收尾那条 `status` 一起报上来（`AgentEnvelope.pending`）。
 * 2. **卡片把"说不出结论"画成了"还等着你"。** `requestOutcomes` 只活在界面进程里，
 *    重连即空，于是 `requestStatusOf` 答 `undefined`；而卡头此前把 `undefined` 与
 *    `pending` 一视同仁。第一层修完之后按钮不再有人接，卡片却还在喊人来点。
 *
 * 判据分别落在这两层上，都不断言文案：一层看队列，一层看 `data-request-head`。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { emptyLive, reduceLive, type LiveState } from '@/app/composition/live-state.js';
import { projectRequestRow } from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { RequestCard } from '@/features/conversation/ui/requests/RequestCard.js';
import {
  parseClientEnvelope,
  type AgentEnvelope,
} from '@/platform/host/contracts/client-envelope.js';

afterEach(() => {
  cleanup();
});

const SESSION = 's1';

function requestFrame(id: string, seq: number): unknown {
  return {
    v: 2,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'request',
    id,
    request: {
      type: 'permission',
      violation: { kind: 'fs.write', enforcedBy: 'agent' },
      callId: `call-${id}`,
      toolName: 'file_write',
    },
  };
}

/** 一个刚连上来的界面：会话在列表里，转录空着。 */
function opened(): LiveState {
  return reduceLive(emptyLive(), {
    type: 'hydrate',
    sessions: [
      { sessionId: SESSION, workspaceId: 'w1', phase: 'needs-input', pendingRequests: [] },
    ],
  });
}

function envelopesInto(state: LiveState, envelopes: readonly AgentEnvelope[]): LiveState {
  return envelopes.reduce(
    (acc, envelope) => reduceLive(acc, { type: 'envelope', envelope }),
    state,
  );
}

function pendingIdsOf(state: LiveState): readonly string[] {
  return (state.sessions.find((one) => one.sessionId === SESSION)?.pendingRequests ?? []).map(
    (one) => one.id,
  );
}

describe('重连时的未决请求', () => {
  it('后台服务说只剩一个停着，界面就只留那一个', () => {
    const state = envelopesInto(opened(), [
      // attach 补发：两次审批的帧都在内存帧表里，界面分不出哪个还活着。
      { type: 'frame', sessionId: SESSION, frame: requestFrame('答过的', 1) },
      { type: 'frame', sessionId: SESSION, frame: requestFrame('还停着的', 2) },
      // 收尾那条 status 才是事实：`RequestHub` 里只剩后一个。
      {
        type: 'status',
        sessionId: SESSION,
        phase: 'needs-input',
        pending: [{ id: '还停着的', request: { type: 'permission' } as never }],
      },
    ]);

    expect(pendingIdsOf(state)).toEqual(['还停着的']);
  });

  /**
   * **名单与相位打架时，以名单为准。**
   *
   * 收到一条 ended 相位（`idle` / `error`）时界面会清空未决表——那是一个推断
   * （"收场了应该就没人接了"）。而名单是宿主查出来的事实。两者今天产不出冲突
   * （收场时 `dropSession` 排在 `emitStatus(idle)` 之前），但这条用例钉的是**谁赢**：
   * 少了它，把 reducer 里那两手对调一下，全仓一条用例都不会红。
   */
  it('相位说收场了、名单说还停着一个，听名单的', () => {
    const state = envelopesInto(opened(), [
      { type: 'frame', sessionId: SESSION, frame: requestFrame('还停着的', 1) },
      {
        type: 'status',
        sessionId: SESSION,
        phase: 'idle',
        pending: [{ id: '还停着的', request: { type: 'permission' } as never }],
      },
    ]);

    expect(pendingIdsOf(state)).toEqual(['还停着的']);
  });

  it('后台服务说一个都不剩，界面就清空', () => {
    const state = envelopesInto(opened(), [
      { type: 'frame', sessionId: SESSION, frame: requestFrame('答过的', 1) },
      { type: 'status', sessionId: SESSION, phase: 'needs-input', pending: [] },
    ]);

    expect(pendingIdsOf(state)).toEqual([]);
  });

  it('后台服务说不出来时维持原样——那是老版本，不是"一个都没有"', () => {
    const state = envelopesInto(opened(), [
      { type: 'frame', sessionId: SESSION, frame: requestFrame('还停着的', 1) },
      { type: 'status', sessionId: SESSION, phase: 'needs-input' },
    ]);

    expect(pendingIdsOf(state)).toEqual(['还停着的']);
  });

  it('结论说不出来的历史审批卡，不冒充"还等着你"', () => {
    const row: GuiRow = {
      id: '答过的',
      kind: 'request',
      seq: 1,
      frozen: false,
      requestType: 'permission',
      violationKind: 'fs.write',
    };
    // 重连之后正是这个形态：不在未决表里，落点也没人记得。
    const projected = projectRequestRow(row, { pendingIds: [], outcomes: {} });
    render(<RequestCard row={projected} />);

    expect(document.querySelector('[data-request-head]')?.getAttribute('data-request-head')).toBe(
      'settled',
    );
  });
});

/**
 * **穿过信封解析那一关**——上面那几条全是手搓 `AgentEnvelope` 直接喂 reducer 的，
 * 而生产路径上没有任何一条信封是那样进来的。
 *
 * `parseClientEnvelope` 是**逐字段白名单重建**：它不认识的字段一律不往下传。于是
 * 宿主那半边把名单挂上去、reducer 这半边把名单读进来，两头都写好了、各自都有用例，
 * 中间这一关却把它整个丢掉——**全仓的用例一条都不会红，而用户看到的和没改一样**。
 * 本仓 CLAUDE.md 给这种形态点过名（`orphanJobsOf`：有实现、有用例、有导出，零调用者）。
 *
 * 同一道关口上还压着一条**早就存在**的同形缺陷：`replay` 也没在白名单里。也就是说
 * 「回放的请求帧不进未决队列」那道闸从落地起就没在生产里工作过（`history-replay.ts`
 * 明明每一帧都打了标记）。一并钉住。
 */
describe('信封解析那一关', () => {
  it('宿主报的未决名单穿得过来', () => {
    const parsed = parseClientEnvelope({
      type: 'status',
      sessionId: SESSION,
      phase: 'needs-input',
      pending: [{ id: '还停着的', request: { type: 'permission' } }],
    });

    expect(parsed?.type === 'status' ? parsed.pending?.map((one) => one.id) : undefined).toEqual([
      '还停着的',
    ]);
  });

  /**
   * **对面给的东西不许原样进状态。** 这条改动的全部前提就是新老混搭，而
   * `pendingRequests` 随后要被 `withoutRequest` 与 `answerPayloadOf(request.type)`
   * 拿去用——半截条目会当场抛在一个与它来路毫无关系的地方。
   */
  it('半截名单在这一关就被滤掉', () => {
    const parsed = parseClientEnvelope({
      type: 'status',
      sessionId: SESSION,
      phase: 'needs-input',
      pending: [{ id: '' }, null, '不是对象', { id: '好的', request: { type: 'permission' } }],
    });

    expect(parsed?.type === 'status' ? parsed.pending?.map((one) => one.id) : undefined).toEqual([
      '好的',
    ]);
  });

  it('说不出名单的老后台服务，解出来仍然是"没说"，不是空表', () => {
    const parsed = parseClientEnvelope({ type: 'status', sessionId: SESSION, phase: 'idle' });

    expect(parsed?.type === 'status' ? parsed.pending : 'x').toBeUndefined();
  });

  it('回放标记穿得过来——那道闸此前在生产里一次都没工作过', () => {
    const parsed = parseClientEnvelope({
      type: 'frame',
      sessionId: SESSION,
      frame: { v: 2 },
      replay: true,
    });

    expect(parsed?.type === 'frame' ? parsed.replay : undefined).toBe(true);
  });

  /**
   * **整条路走一遍**：线上字节 → 解析 → reducer → 会话上的那份未决表。
   * 这是唯一一条与用户实际看到的东西同形的判据。
   */
  it('从线上那份字节一路走到界面状态：答过的不再摆出来', () => {
    const wire: readonly unknown[] = [
      { type: 'frame', sessionId: SESSION, frame: requestFrame('答过的', 1) },
      { type: 'frame', sessionId: SESSION, frame: requestFrame('还停着的', 2) },
      {
        type: 'status',
        sessionId: SESSION,
        phase: 'needs-input',
        pending: [{ id: '还停着的', request: { type: 'permission' } }],
      },
    ];
    const state = wire
      .map((one) => parseClientEnvelope(JSON.parse(JSON.stringify(one)) as unknown))
      .reduce<LiveState>(
        (acc, envelope) =>
          envelope === undefined ? acc : reduceLive(acc, { type: 'envelope', envelope }),
        opened(),
      );

    expect(pendingIdsOf(state)).toEqual(['还停着的']);
  });
});

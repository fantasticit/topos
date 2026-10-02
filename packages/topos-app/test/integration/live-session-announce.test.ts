/**
 * **后台服务自己开的那条会话，要当场进任务列表。**
 *
 * 后台能力触发时开会话的是后台服务，不是用户。此前界面对这件事一无所知：
 * 会话列表只在启动与切工作区时问一次 `session.list`，此后全靠信封增量更新，而
 * `applyEnvelope` 收到 `status` 时走的是 `sessions.map(...)`——**只更新已经知道的
 * 那些，认不出的一律丢掉**。于是那条任务在屏幕上根本不存在，一直到用户重启客户端。
 *
 * 宿主那一半（到底广播了没有）在 `@topos/host` 的 `session-announce` 用例里。
 */
import { describe, expect, it } from 'vitest';

import { applyEnvelope, emptyLive, reduceLive } from '@/app/composition/live-state.js';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

const hydrated = (): ReturnType<typeof emptyLive> =>
  reduceLive(emptyLive(), {
    type: 'hydrate',
    openedWorkspaceId: 'w',
    sessions: [{ sessionId: 'a', workspaceId: 'w', phase: 'idle', pendingRequests: [] }],
  });

describe('会话新增', () => {
  it('没见过的那条会话进列表', () => {
    const state = applyEnvelope(hydrated(), {
      type: 'session',
      session: { sessionId: 'auto-1', workspaceId: 'w', phase: 'idle', createdAt: 42 },
    });

    expect(state.sessions.map((one) => one.sessionId)).toEqual(['a', 'auto-1']);
    expect(state.sessions.find((one) => one.sessionId === 'auto-1')).toMatchObject({
      workspaceId: 'w',
      phase: 'idle',
      createdAt: 42,
    });
  });

  /**
   * **随后那条 `status` 要落得到它身上。** 这一条与上一条不是同一件事：进得了列表
   * 但收不到相位，屏幕上那条任务会永远停在建起来时的样子——它跑起来了、跑完了，
   * 而列表里一动不动。
   */
  it('进了列表之后，它的相位跟着 status 变', () => {
    let state = applyEnvelope(hydrated(), {
      type: 'session',
      session: { sessionId: 'auto-1', workspaceId: 'w', phase: 'idle' },
    });
    state = applyEnvelope(state, { type: 'status', sessionId: 'auto-1', phase: 'running' });

    expect(state.sessions.map((one) => [one.sessionId, one.phase])).toEqual([
      ['a', 'idle'],
      ['auto-1', 'running'],
    ]);
  });

  /**
   * **线上那份 JSON 也要过得了白名单那一关。**
   *
   * `parseClientEnvelope` 是逐字段重建的：不认识的一律丢掉。漏在这里的形态最难查
   * ——宿主那半边广播了、reducer 那半边收得下，两头各有各的绿用例，而中间这一关把
   * 它整个吃掉，全仓一条都不红。这条链路上真出过一次（`frame` 的 `replay` 标记从
   * 落地起就没在生产里工作过），所以这一条从**文本**喂起。
   */
  it('从线上那行 JSON 一路进得了列表', () => {
    const wire = JSON.stringify({
      type: 'session',
      session: { sessionId: 'auto-2', workspaceId: 'w', phase: 'idle', createdAt: 7 },
    });

    const envelope = parseClientEnvelope(JSON.parse(wire) as unknown);
    expect(envelope).toBeDefined();
    const state = applyEnvelope(hydrated(), envelope as never);

    expect(state.sessions.map((one) => one.sessionId)).toEqual(['a', 'auto-2']);
    expect(state.sessions.find((one) => one.sessionId === 'auto-2')).toMatchObject({
      workspaceId: 'w',
      createdAt: 7,
    });
  });

  /**
   * **别处的会话不进这一屏。**
   *
   * 这条信封是广播的，而任务列表这一侧从来不按工作区过滤——它一直靠宿主
   * `session.list` 按工作区收口（那条收口当初修的正是「同一条会话出现在每一个工作区
   * 的任务列表里，点进去是上一个工作区的对话正文」）。用户级后台作业最容易撞上：任务是
   * 用户级的、每条自带自己的工作区，到点触发时宿主不会去改"此刻打开的是哪一个"。
   */
  it('别的工作区触发的那条不进当前列表', () => {
    const state = applyEnvelope(hydrated(), {
      type: 'session',
      session: { sessionId: 'auto-elsewhere', workspaceId: 'another-workspace', phase: 'idle' },
    });

    expect(state.sessions.map((one) => one.sessionId)).toEqual(['a']);
  });

  it('还没打开任何工作区时不挡——那时列表本来就是宿主给什么显示什么', () => {
    const state = applyEnvelope(emptyLive(), {
      type: 'session',
      session: { sessionId: 'auto-1', workspaceId: 'w', phase: 'idle' },
    });

    expect(state.sessions.map((one) => one.sessionId)).toEqual(['auto-1']);
  });

  it('缺了工作区的那条整条不要——画出来也是一行点不开的任务', () => {
    expect(
      parseClientEnvelope({ type: 'session', session: { sessionId: 'auto-3' } }),
    ).toBeUndefined();
  });

  /**
   * **已经在列表里的那条不许被这条信封抹掉。**
   *
   * 断线重连时宿主会把它知道的会话再说一遍，而界面手里那份可能已经攒了标题、
   * 未决的提问与整段转录。拿信封里那份裸的会话整个替换掉，用户会看到自己正开着的
   * 那条任务突然掉了标题、答到一半的卡片消失。
   */
  it('已经在列表里的那条保住它的标题与未决提问', () => {
    let state = reduceLive(emptyLive(), {
      type: 'hydrate',
      sessions: [
        {
          sessionId: 'a',
          workspaceId: 'w',
          phase: 'running',
          preview: '查一下昨天的构建',
          pendingRequests: [{ id: 'q1', request: { type: 'input', prompt: '?' } }],
        },
      ],
    });
    state = applyEnvelope(state, {
      type: 'session',
      session: { sessionId: 'a', workspaceId: 'w', phase: 'idle' },
    });

    expect(state.sessions).toHaveLength(1);
    expect(state.sessions[0]).toMatchObject({
      preview: '查一下昨天的构建',
      phase: 'running',
      pendingRequests: [{ id: 'q1' }],
    });
  });
});

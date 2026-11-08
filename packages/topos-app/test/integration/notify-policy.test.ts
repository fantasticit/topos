/**
 * **什么时候该弹系统通知。**
 *
 * 这条能力要治的事故很具体：一次运行停在 `needs-input` 等用户批准，而窗口在后台——
 * 他根本不知道要批准，运行就那么停着。任务跑完同理。
 *
 * 用例分两组：**该发的一条都不许漏**（漏了就是这个 bug 原样还在），
 * **不该发的一条都不许发**（噪音会让用户把整类通知关掉，连要紧的那条一起没）。
 */
import { describe, expect, it } from 'vitest';

import { notificationsFor, type Notification } from '@/app/composition/notify-policy.js';
import { type UiSession } from '@/features/conversation/model/session.js';

function session(
  sessionId: string,
  phase: UiSession['phase'],
  preview = '调研万科',
  presentation?: UiSession['presentation'],
): UiSession {
  return {
    sessionId,
    workspaceId: 'ws',
    phase,
    pendingRequests: [],
    preview,
    ...(presentation === undefined ? {} : { presentation }),
  } as UiSession;
}

function fire(
  before: readonly UiSession[],
  after: readonly UiSession[],
  focused = false,
): readonly Notification[] {
  return notificationsFor({ before, after, focused });
}

describe('该发的', () => {
  it('停下来等批准时发一条', () => {
    const out = fire([session('s1', 'running')], [session('s1', 'needs-input')]);

    expect(out.map((one) => one.kind)).toEqual(['needs-input']);
    expect(out[0]?.sessionId).toBe('s1');
  });

  it('跑完了发一条', () => {
    expect(fire([session('s1', 'running')], [session('s1', 'idle')]).map((o) => o.kind)) //
      .toEqual(['finished']);
  });

  it('失败了发一条', () => {
    expect(fire([session('s1', 'running')], [session('s1', 'error')]).map((o) => o.kind)) //
      .toEqual(['failed']);
  });

  it('通知里说得出是哪一条任务', () => {
    const out = fire([session('s1', 'running', '调研万科')], [session('s1', 'idle', '调研万科')]);

    expect(out[0]?.body).toBe('调研万科');
  });

  it('没有标题时仍给出可读的通知正文，不暴露会话标识', () => {
    const out = fire([session('s1', 'running', '')], [session('s1', 'idle', '')]);

    expect(out[0]?.body).not.toBe('s1');
    expect(out[0]?.body.trim().length).toBeGreaterThan(0);
  });

  it('多条同时变化各发各的', () => {
    const out = fire(
      [session('s1', 'running'), session('s2', 'running')],
      [session('s1', 'idle'), session('s2', 'error')],
    );

    expect(out.map((one) => `${one.sessionId}:${one.kind}`)).toEqual(['s1:finished', 's2:failed']);
  });
});

describe('不该发的', () => {
  it('外部受众会话等待答复时不弹本机确认通知', () => {
    expect(
      fire(
        [session('remote-1', 'running', '调研万科', { notifyNeedsInput: false })],
        [session('remote-1', 'needs-input', '调研万科', { notifyNeedsInput: false })],
      ),
    ).toEqual([]);
  });

  it('会话标识前缀没有通知语义', () => {
    expect(
      fire([session('connector-random', 'running')], [session('connector-random', 'needs-input')]),
    ).toHaveLength(1);
  });

  it('窗口在前台时一条都不发——用户已经看见了', () => {
    expect(fire([session('s1', 'running')], [session('s1', 'needs-input')], true)).toEqual([]);
  });

  /** 会话清单被反复推下来；按状态发的话同一件事每推一次就弹一条。 */
  it('状态没变就不发，哪怕清单又推了一遍', () => {
    expect(fire([session('s1', 'needs-input')], [session('s1', 'needs-input')])).toEqual([]);
  });

  /**
   * `idle` 是**静止态**：一条从没跑过的会话也是 `idle`。不区分"刚跑完"与"本来就闲着"
   * 的话，第一次拿到清单就会给每条闲着的任务各弹一条「任务已完成」。
   */
  it('本来就闲着的不算「刚完成」', () => {
    expect(fire([session('s1', 'idle')], [session('s1', 'idle')])).toEqual([]);
    expect(fire([session('s1', 'error')], [session('s1', 'idle')])).toEqual([]);
  });

  it('首次见到的会话不补发历史——换工作区不该炸出一屏通知', () => {
    expect(fire([], [session('s1', 'error'), session('s2', 'idle')])).toEqual([]);
  });

  it('开始跑不发通知：那是用户自己按的', () => {
    expect(fire([session('s1', 'idle')], [session('s1', 'running')])).toEqual([]);
  });

  it('从等批准回到运行中不发——他刚批完，不需要再被告知一次', () => {
    expect(fire([session('s1', 'needs-input')], [session('s1', 'running')])).toEqual([]);
  });
});

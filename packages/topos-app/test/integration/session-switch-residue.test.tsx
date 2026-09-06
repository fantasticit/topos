/**
 * **上一条会话的失败，不许跟到下一条会话身上。**
 *
 * `lastError` / `lastErrorCode` / `lastUserText` 是三个全局字段，切换或新建会话时
 * 没有任何东西清它们，而 `submitErrorOf` 把**当前** `sessionId` 和**陈旧的**
 * `lastUserText` 绑在一起。实测形态：
 *
 *   s1 发送撞上 SESSION_LOCKED → 新建 s2 → 那条占用提示仍挂着 →
 *   点「强制接管」→ 对**从没被锁过的 s2** 强抢锁，并把 s1 那句话灌进 s2。
 *
 * 一次动作同时踩了"发错会话"和"无缘无故抢锁"两件事。
 */
import { describe, expect, it } from 'vitest';

import { submitErrorOf } from '@/app/composition/app-flows.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';

describe('切到另一条会话之后', () => {
  it('上一条的失败提示不再显示', () => {
    let live = reduceLive(emptyLive(), { type: 'local-user', sessionId: 's1', text: '第一句' });
    live = reduceLive(live, {
      type: 'error',
      message: '会话 s1 正被占用。',
      code: 'SESSION_LOCKED',
      sessionId: 's1',
    });

    const props = submitErrorOf({
      live,
      bridge: undefined,
      sessionId: 's2',
      sandboxMode: 'workspace-write',
      dispatchLive: () => undefined,
    });

    expect(props.message).toBe('');
  });

  it('还在原来那条会话上时照常显示——上一条不是把提示整个关掉了', () => {
    let live = reduceLive(emptyLive(), { type: 'local-user', sessionId: 's1', text: '第一句' });
    live = reduceLive(live, {
      type: 'error',
      message: '会话 s1 正被占用。',
      code: 'SESSION_LOCKED',
      sessionId: 's1',
    });

    const props = submitErrorOf({
      live,
      bridge: undefined,
      sessionId: 's1',
      sandboxMode: 'workspace-write',
      dispatchLive: () => undefined,
    });

    expect(props.code).toBe('SESSION_LOCKED');
    expect(props.message).toContain('占用');
  });

  it('没有会话上下文的失败（连不上宿主）照常显示', () => {
    const live = reduceLive(emptyLive(), { type: 'error', message: '未连接宿主。' });

    const props = submitErrorOf({
      live,
      bridge: undefined,
      sessionId: 's9',
      sandboxMode: 'workspace-write',
      dispatchLive: () => undefined,
    });

    expect(props.message).toBe('未连接宿主。');
  });
});

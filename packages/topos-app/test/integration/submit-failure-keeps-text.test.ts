/**
 * **提交失败时，用户那句话必须找得回来。**
 *
 * 会话队列那一轮之后，提交不再往对话流里画（排队中的句子不该出现在那儿），而输入框
 * 在 `onSend` 之后就清空了。于是失败路径上那句话**哪儿都不在**：
 *
 *  - 模型档案被删（`requireModel` 抛）、工作区被移走——宿主既不发队列快照也不发用户
 *    轮次帧，转录里没有那一行；
 *  - 会话锁被别人握着那一档还有 `lastUserText` 撑着的「强制接管并重发」，其余几档没有。
 *
 * 用户看到的是一条错误横幅，和一个空的输入框——他刚写的那段话没了。
 *
 * 所以失败时把原文放回输入框：**它是这条改动引入的唯一一处真实数据丢失面**。
 */
import { describe, expect, it } from 'vitest';

import { sendLive } from '@/app/composition/app-flows.js';
import type { AppAction, AppState } from '@/app/composition/app-state.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import { buildPayload } from '@/shared/lib/slash.js';

/** 一台 `session.submit` 必然失败的假宿主。 */
function failingBridge() {
  return {
    async call(method: string): Promise<unknown> {
      if (method === 'workspace.list') {
        return [{ id: 'w1', name: 'w1' }];
      }
      if (method === 'session.create') {
        return { sessionId: 's1', workspaceId: 'w1', phase: 'idle' };
      }
      if (method === 'session.submit') {
        throw new Error('MODEL_NOT_CONFIGURED');
      }
      return undefined;
    },
    subscribe() {
      return () => undefined;
    },
  };
}

async function submitAndCollect(): Promise<{
  actions: AppAction[];
  live: LiveAction[];
  state: AppState;
}> {
  const actions: AppAction[] = [];
  const live: LiveAction[] = [];
  let state: AppState = { ...initialState(), workspaceId: 'w1', currentSessionId: 's1' };
  await sendLive(
    failingBridge() as never,
    state,
    [{ id: 'w1', name: 'w1' }],
    buildPayload({ workspaceId: 'w1', sandboxMode: 'workspace-write', text: '帮我把这段改写一下' }),
    (action) => {
      actions.push(action);
      state = reduceApp(state, action);
    },
    (action) => {
      live.push(action);
    },
  );
  return { actions, live, state };
}

describe('提交失败', () => {
  it('把原文放回输入框——它不在对话流里，也不在别处', async () => {
    const { state } = await submitAndCollect();

    expect(state.pendingPrompt).toBe('帮我把这段改写一下');
  });

  it('照旧报错，不是把失败吞掉换成一次静默回填', async () => {
    const { live } = await submitAndCollect();

    expect(live.some((one) => one.type === 'error')).toBe(true);
  });

  it('不把用户拽回起始页——他正看着这条对话', async () => {
    const { state } = await submitAndCollect();

    expect(state.route).not.toBe('launchpad');
  });
});

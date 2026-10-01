import { describe, expect, it, vi } from 'vitest';

import { initialState, reduceApp, type AppAction } from '@/app/composition/app-state';
import { composeTask } from '@/app/composition/compose-task';

import { createFakeHost } from '../../fake-host.js';

describe('扩展页任务创建', () => {
  it('创建成功后才填入新任务，保留原始请求', async () => {
    const bridge = createFakeHost();
    let state = { ...initialState(), workspaceId: 'one' };
    const actions: AppAction[] = [];
    await composeTask(
      '整理知识',
      bridge,
      'one',
      [{ id: 'one', name: 'One' }],
      (action) => {
        actions.push(action);
        state = reduceApp(state, action);
      },
      () => undefined,
    );
    expect(actions.at(-1)).toEqual({ type: 'compose-prompt', text: '整理知识' });
    expect(state.currentSessionId).toBe('s1');
    expect(state.pendingPrompt).toBe('整理知识');
  });

  it('创建失败不会将请求预填到旧会话', async () => {
    const bridge = createFakeHost();
    bridge.call = vi.fn().mockRejectedValue(new Error('创建失败'));
    const dispatch = vi.fn();
    await composeTask(
      '整理知识',
      bridge,
      'one',
      [{ id: 'one', name: 'One' }],
      dispatch,
      () => undefined,
    );
    expect(dispatch.mock.calls.some(([action]) => action.type === 'compose-prompt')).toBe(false);
  });
});

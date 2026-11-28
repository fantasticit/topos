import { expect, it } from 'vitest';
import { keepLiveSessionDetails } from '@/app/composition/live-session-details.js';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
it('任务列表刷新不撤销已解析隐藏会话的当前视图', () => {
  const hidden = {
    sessionId: 'private',
    workspaceId: 'w1',
    phase: 'idle' as const,
    pendingRequests: [],
    presentation: { hidden: true as const, identity: { name: '本机助理' } },
  };
  const sessions = keepLiveSessionDetails([hidden], []);
  let state = { ...initialState(), workspaceId: 'w1', sessions: [hidden] };
  state = reduceApp(state, { type: 'select-session', sessionId: hidden.sessionId }) as typeof state;
  state = reduceApp(state, { type: 'sessions', sessions }) as typeof state;
  expect(state.route).toBe('transcript');
  expect(state.currentSessionId).toBe(hidden.sessionId);
  expect(sessions[0]?.presentation?.identity).toEqual(hidden.presentation.identity);
});

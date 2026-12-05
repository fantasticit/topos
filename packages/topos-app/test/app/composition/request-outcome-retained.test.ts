import { describe, expect, it } from 'vitest';
import { emptyLive, reduceLive, type LiveState } from '@/app/composition/live-state.js';
import { requestStatusOf } from '@/features/conversation/model/requests/pending-request.js';

/*
 * 作答落点只存在界面进程里，后台列回来的会话对象从不带它。会话列表刷新或按会话
 * 重新解析时若整份替换，答过的卡片会退回「无状态」，标题变成不带结论的记录。
 */
const SESSION = { sessionId: 's1', workspaceId: 'w1', phase: 'idle' as const, pendingRequests: [] };

function answered(): LiveState {
  const state = reduceLive(emptyLive(), {
    type: 'hydrate',
    sessions: [SESSION],
    sessionsWorkspaceId: 'w1',
  });
  return reduceLive(state, {
    type: 'answered',
    sessionId: 's1',
    requestId: 'r1',
    value: '授权并执行',
    choiceId: 'authorize-task',
  });
}

function statusIn(state: LiveState) {
  const session = state.sessions.find((item) => item.sessionId === 's1');
  return requestStatusOf(
    { id: 'r1' },
    { pendingIds: [], outcomes: session?.requestOutcomes ?? {} },
  );
}

describe('作答落点跨会话刷新保留', () => {
  it('会话列表刷新后已答的提问仍是已答', () => {
    const state = reduceLive(answered(), {
      type: 'hydrate',
      sessions: [{ ...SESSION, statusRevision: 2 }],
      sessionsWorkspaceId: 'w1',
    });
    expect(statusIn(state)).toBe('answered');
  });

  it('列表带回较旧状态时落点同样保留', () => {
    let state = reduceLive(answered(), {
      type: 'hydrate',
      sessions: [{ ...SESSION, statusRevision: 5 }],
      sessionsWorkspaceId: 'w1',
    });
    state = reduceLive(state, {
      type: 'hydrate',
      sessions: [{ ...SESSION, statusRevision: 3 }],
      sessionsWorkspaceId: 'w1',
    });
    expect(statusIn(state)).toBe('answered');
  });

  it('按会话重新解析后已答的提问仍是已答', () => {
    const state = reduceLive(answered(), { type: 'put-session', session: { ...SESSION } });
    expect(statusIn(state)).toBe('answered');
  });
});

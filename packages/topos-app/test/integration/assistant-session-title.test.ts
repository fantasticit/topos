import { expect, it } from 'vitest';
import { asSessions } from '@/features/conversation/data/sessions-parse.js';
import { sessionTitleOf } from '@/features/conversation/model/session-title.js';
import { byRecency } from '@/shared/lib/recency.js';

it('通道任务名称优先于消息标题，并始终排在普通任务之前', () => {
  const sessions = asSessions([
    {
      sessionId: 'channel',
      workspaceId: 'w',
      phase: 'idle',
      presentation: {
        title: '固定名称',
        icon: 'data:image/png;base64,aWNvbg==',
        pinned: true,
      },
      title: '旧消息',
      createdAt: 1,
    },
    { sessionId: 'new', workspaceId: 'w', phase: 'idle', title: '普通任务', createdAt: 100 },
  ]);
  expect(sessions[0]?.presentation?.icon).toBe('data:image/png;base64,aWNvbg==');
  expect(sessionTitleOf(sessions[0]!, undefined)).toBe(sessions[0]!.presentation?.title);
  expect(byRecency(sessions).map((one) => one.sessionId)).toEqual(['channel', 'new']);
});

it('会话清单保留宿主给出的召集身份，供协作目录归入原小队', () => {
  const [session] = asSessions([
    {
      sessionId: 'group-task',
      workspaceId: 'w',
      phase: 'running',
      summon: { provider: '@fixture/roster', id: 'delivery' },
    },
  ]);

  expect(session?.summon).toEqual({ provider: '@fixture/roster', id: 'delivery' });
});

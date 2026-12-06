import { expect, it } from 'vitest';

import {
  nextAttentionSessionId,
  trackUnviewed,
  type PhaseSnapshot,
} from '@/features/conversation/model/unviewed.js';
import type { UiSession } from '@/features/conversation/model/session.js';

function session(sessionId: string, phase: UiSession['phase'], createdAt = 0): UiSession {
  return { sessionId, workspaceId: 'w', phase, pendingRequests: [], createdAt };
}

function step(
  before: readonly UiSession[],
  after: readonly UiSession[],
  unviewed: ReadonlySet<string> = new Set(),
  viewing: ReadonlySet<string> = new Set(),
) {
  const previous: PhaseSnapshot = new Map(before.map((one) => [one.sessionId, one.phase]));
  return trackUnviewed(previous, after, unviewed, viewing);
}

it('U18 跑完或进入待确认、且没在看的任务记为未查看；正在看的不计', () => {
  const next = step(
    [
      session('a', 'running'),
      session('b', 'running'),
      session('c', 'idle'),
      session('d', 'running'),
    ],
    [session('a', 'idle'), session('b', 'needs-input'), session('c', 'idle'), session('d', 'idle')],
    new Set(),
    new Set(['d']),
  );
  expect([...next].sort()).toEqual(['a', 'b']);
});

it('U18 失败收尾同样记为未查看；排队到运行之间的变化不计', () => {
  const next = step(
    [session('a', 'running'), session('b', 'queued')],
    [session('a', 'error'), session('b', 'running')],
  );
  expect([...next]).toEqual(['a']);
});

it('U18 打开即清除；从列表消失（归档、删除）的一并清除', () => {
  const next = step(
    [session('a', 'idle'), session('b', 'idle')],
    [session('a', 'idle')],
    new Set(['a', 'b']),
    new Set(['a']),
  );
  expect(next.size).toBe(0);
});

it('U18 第一次见到的任务不凭空记为未查看（启动时的初始列表）', () => {
  const next = trackUnviewed(
    new Map(),
    [session('a', 'idle'), session('b', 'needs-input')],
    new Set(),
    new Set(),
  );
  expect(next.size).toBe(0);
});

it('U22 需要处理：待确认优先，其次未查看，按更新时间从近到远循环；没有时不动作', () => {
  const sessions = [
    session('old-input', 'needs-input', 1),
    session('new-input', 'needs-input', 3),
    session('done', 'idle', 5),
    session('plain', 'idle', 9),
  ];
  const unviewed = new Set(['done']);
  const activity = new Map<string, number>();
  expect(nextAttentionSessionId(sessions, unviewed, null, activity)).toBe('new-input');
  expect(nextAttentionSessionId(sessions, unviewed, 'new-input', activity)).toBe('old-input');
  expect(nextAttentionSessionId(sessions, unviewed, 'old-input', activity)).toBe('done');
  expect(nextAttentionSessionId(sessions, unviewed, 'done', activity)).toBe('new-input');
  expect(nextAttentionSessionId(sessions, unviewed, 'plain', activity)).toBe('new-input');
  expect(nextAttentionSessionId([session('plain', 'idle')], new Set(), null, activity)).toBe(
    undefined,
  );
});

it('U22 「更新时间」优先取任务事实里的最近活动时刻', () => {
  const sessions = [session('a', 'needs-input', 9), session('b', 'needs-input', 1)];
  const activity = new Map([['b', 20]]);
  expect(nextAttentionSessionId(sessions, new Set(), null, activity)).toBe('b');
});

import { expect, it } from 'vitest';
import { notificationsFor } from '@/app/composition/notify-policy.js';
import type { UiSession } from '@/features/conversation/model/session.js';

const running: UiSession = {
  sessionId: 'task',
  workspaceId: 'one',
  phase: 'running',
  pendingRequests: [],
};
it('失败回执不变成完成通知，停止不发完成，新审批优先于旧终态', () => {
  const failed: UiSession = { ...running, phase: 'idle', runOutcome: 'failed' };
  expect(
    notificationsFor({ before: [running], after: [failed], focused: false }).map(
      (item) => item.kind,
    ),
  ).toEqual(['failed']);
  const stopped: UiSession = { ...running, phase: 'idle', runOutcome: 'stopped' };
  expect(notificationsFor({ before: [running], after: [stopped], focused: false })).toEqual([]);
  expect(
    notificationsFor({
      before: [stopped],
      after: [{ ...stopped, phase: 'needs-input' }],
      focused: false,
    }).map((item) => item.kind),
  ).toEqual(['needs-input']);
  expect(notificationsFor({ before: [], after: [failed], focused: false })).toEqual([]);
  expect(notificationsFor({ before: [running], after: [failed], focused: true })).toEqual([]);
});

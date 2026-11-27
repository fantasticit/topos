import { expect, it } from 'vitest';
import {
  taskViewSessions,
  type TaskViewPreference,
} from '@/features/conversation/model/task-view.js';
import type { UiSession } from '@/features/conversation/model/session.js';
it('标签按 OR 过滤且活动/创建排序互不混用，原集合不被修改', () => {
  const sessions: UiSession[] = [
    { workspaceId: 'w', sessionId: 'a', phase: 'idle', pendingRequests: [], createdAt: 100 },
    { workspaceId: 'w', sessionId: 'b', phase: 'idle', pendingRequests: [], createdAt: 200 },
  ];
  const facts = [
    { ref: { workspaceId: 'w', sessionId: 'a' }, tagIds: ['one'], activityAt: 300 },
    { ref: { workspaceId: 'w', sessionId: 'b' }, tagIds: ['two'], activityAt: 100 },
  ];
  const view: TaskViewPreference = {
    style: 'list',
    sortBy: 'activity',
    groupBy: 'workspace',
    fields: ['time'],
    filters: { tagIds: ['one', 'two'] },
  };
  expect(taskViewSessions(sessions, view, facts).map((item) => item.sessionId)).toEqual(['a', 'b']);
  expect(
    taskViewSessions(sessions, { ...view, sortBy: 'created' }, facts).map((item) => item.sessionId),
  ).toEqual(['b', 'a']);
  expect(
    taskViewSessions(sessions, { ...view, filters: { tagIds: ['one'] } }, facts).map(
      (item) => item.sessionId,
    ),
  ).toEqual(['a']);
  expect(sessions.map((item) => item.sessionId)).toEqual(['a', 'b']);
});

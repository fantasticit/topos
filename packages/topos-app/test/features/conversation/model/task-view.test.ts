import { expect, it } from 'vitest';
import { byRecency } from '@/shared/lib/recency.js';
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

it('通用固定会话在普通任务之前，活动更新不改变固定会话顺序', () => {
  const make = (sessionId: string, createdAt: number, title?: string): UiSession => ({
    sessionId,
    workspaceId: 'w',
    createdAt,
    phase: 'idle',
    pendingRequests: [],
    ...(title ? { presentation: { pinned: true, title } } : {}),
  });
  const sessions = [
    make('z', 4, '乙'),
    make('normal', 1),
    make('a2', 3, '甲'),
    make('a1', 2, '甲'),
  ];
  const view: TaskViewPreference = {
    style: 'list',
    sortBy: 'activity',
    groupBy: 'workspace',
    fields: [],
    filters: { tagIds: [] },
  };
  for (const activityAt of [0, 100]) {
    const facts = sessions.map((s, i) => ({
      ref: { workspaceId: 'w', sessionId: s.sessionId },
      tagIds: [],
      activityAt: s.sessionId === 'normal' ? activityAt : 99 - i,
    }));
    expect(byRecency(sessions).map((s) => s.sessionId)).toEqual(['a1', 'a2', 'z', 'normal']);
    expect(
      taskViewSessions(sessions, { ...view, sortBy: 'created' }, facts).map((s) => s.sessionId),
    ).toEqual(['a1', 'a2', 'z', 'normal']);
    expect(taskViewSessions(sessions, view, facts).map((s) => s.sessionId)).toEqual([
      'a1',
      'a2',
      'z',
      'normal',
    ]);
  }
});

it('同活动键和创建键使用确定顺序，输入重列和查看相位不改变顺序', () => {
  const sessions: UiSession[] = ['b', 'a'].map((sessionId) => ({
    sessionId,
    workspaceId: 'w',
    createdAt: 100,
    phase: 'idle',
    pendingRequests: [],
  }));
  const facts = sessions.map((s) => ({ ref: s, tagIds: [], activityAt: 300 }));
  const ids = (rows: readonly UiSession[]) =>
    taskViewSessions(rows, undefined, facts).map((s) => s.sessionId);
  expect(ids(sessions)).toEqual(['a', 'b']);
  expect(ids([...sessions].reverse())).toEqual(['a', 'b']);
  expect(ids(sessions.map((s) => ({ ...s, phase: 'running' })))).toEqual(['a', 'b']);
});

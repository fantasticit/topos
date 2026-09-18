/**
 * **任务行只在它自己的那条任务变了时才重画。**
 *
 * ## 用户报的现象
 *
 * 「任务较多时，整个 app 页面也卡。」
 *
 * ## 根因
 *
 * 界面状态挂在根部一个 reducer 上，**任何一条会话的任何一帧**都让整棵树重渲，侧栏也在
 * 里面。每一行拿到的 `onClick` 是现造的箭头函数，行组件本身也没有 memo——于是展开
 * 「查看更多」之后，每一帧都要把全部任务行重画一遍。实测 1000 条任务时每帧 119ms，
 * 且随任务数线性增长。
 *
 * ## 判据
 *
 * 每一行渲染时都要格式化一次创建时刻（`relativeSessionTime`），数它被调了几次即数
 * 画了几行——与墙钟无关。
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { UiSession } from '@/features/conversation/model/index.js';

const rowRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/features/conversation/model/session-time.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/conversation/model/session-time.js')>();
  return {
    ...actual,
    relativeSessionTime: (at: number) => {
      rowRenders.count += 1;
      return actual.relativeSessionTime(at);
    },
  };
});

const { SidebarWorkspaceGroups } = await import('@/app/shell/SidebarWorkspaceGroups.js');

afterEach(cleanup);

const WORKSPACES = [{ id: 'main', name: 'main' }] as const;

function sessionsOf(count: number): UiSession[] {
  return Array.from({ length: count }, (_, index) => ({
    sessionId: `s${String(index)}`,
    workspaceId: 'main',
    phase: 'idle',
    pendingRequests: [],
    createdAt: 1_700_000_000_000 + index,
  }));
}

function harness(initial: UiSession[]) {
  const selected: string[] = [];
  let setSessions = (_next: UiSession[]): void => undefined;
  let bump = (): void => undefined;
  function Parent() {
    const [sessions, set] = useState(initial);
    const [tick, setTick] = useState(0);
    setSessions = set;
    bump = () => setTick((value) => value + 1);
    return (
      <SidebarWorkspaceGroups
        workspaces={WORKSPACES}
        sessions={sessions}
        currentWorkspaceId="main"
        currentSessionId={null}
        // 与 `AppSidebar` 同形：每次渲染现造一个处理器，且闭包里带着当次的状态。
        onSelectSession={(session) => selected.push(`${session.sessionId}@${String(tick)}`)}
        onArchiveSession={() => undefined}
      />
    );
  }
  render(<Parent />);
  return {
    selected,
    rerenderParent: () => act(() => bump()),
    replace: (next: UiSession[]) => act(() => setSessions(next)),
  };
}

it('父组件重渲而任务没变时，一行都不重画', () => {
  const view = harness(sessionsOf(50));
  expect(rowRenders.count).toBe(50);
  rowRenders.count = 0;
  view.rerenderParent();
  view.rerenderParent();
  expect(rowRenders.count).toBe(0);
});

it('一条任务变了，只重画那一行', () => {
  const initial = sessionsOf(50);
  const view = harness(initial);
  rowRenders.count = 0;
  view.replace(
    initial.map((session, index) =>
      index === 7 ? { ...session, phase: 'running' as const } : session,
    ),
  );
  expect(rowRenders.count).toBe(1);
});

it('行没重画，点下去调的仍是最新一次渲染交进来的处理器', () => {
  const view = harness(sessionsOf(3));
  view.rerenderParent();
  view.rerenderParent();
  const row = document.querySelector<HTMLElement>('[data-session="s1"]');
  fireEvent.click(row!);
  expect(view.selected).toEqual(['s1@2']);
});

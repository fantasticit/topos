/**
 * **根组件每收一帧就渲染一次，这一次渲染里不许有白做的事。**
 *
 * 界面状态挂在根组件一个 reducer 上，模型流式输出时每秒几十帧。下面每一条都是在
 * 那条路上实测到的浪费：结果被丢掉的求值、没变却换了身份的数组（它会让侧栏重排、
 * 通知效应重跑）。判据都是「做了几次」或「是不是同一个」，与墙钟无关。
 */
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { applyEnvelope, emptyLive, upsertSession } from '@/app/composition/live-state.js';
import { titledSessions } from '@/features/conversation/model/session-title.js';
import { createFakeHost } from '../fake-host.js';

const referenceFiles = vi.hoisted(() => ({ count: 0, composer: 0 }));

vi.mock('@/features/conversation/model/composer/composer-files.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/features/conversation/model/composer/composer-files.js')
    >();
  return {
    ...actual,
    composerFilesOf: (...args: Parameters<typeof actual.composerFilesOf>) => {
      referenceFiles.composer += 1;
      return actual.composerFilesOf(...args);
    },
  };
});

vi.mock('@/app/composition/surface-reference-files.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/app/composition/surface-reference-files.js')>();
  return {
    ...actual,
    surfaceReferenceFilesOf: (...args: Parameters<typeof actual.surfaceReferenceFilesOf>) => {
      referenceFiles.count += 1;
      return actual.surfaceReferenceFilesOf(...args);
    },
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function delta(seq: number) {
  return {
    v: 1,
    runId: 'r1',
    seq,
    ts: seq,
    kind: 'event',
    event: { type: 'message.delta', channel: 'answer', text: 'x', messageId: 'm1' },
  };
}

it('初始状态只求值一次——每帧读一遍快捷键存储再丢掉是白做', async () => {
  const host = createFakeHost();
  const read = vi.spyOn(Storage.prototype, 'getItem');
  render(<App bridge={host} />);
  await waitFor(() => expect(document.querySelector('[data-sidebar="true"]')).not.toBeNull());
  const shortcutReads = () =>
    read.mock.calls.filter(([key]) => key === 'topos.app-shortcuts.v1').length;
  const before = shortcutReads();
  for (let seq = 1; seq <= 5; seq += 1) {
    act(() => {
      host.emit({ type: 'frame', sessionId: 's9', frame: delta(seq) } as never);
    });
  }
  expect(shortcutReads()).toBe(before);
});

it('一帧普通输出不让会话清单换身份', () => {
  const seeded = upsertSession(emptyLive(), {
    sessionId: 's1',
    workspaceId: 'w',
    phase: 'running',
    pendingRequests: [],
  });
  const next = applyEnvelope(seeded, { type: 'frame', sessionId: 's1', frame: delta(1) as never });
  expect(next.sessions).toBe(seeded.sessions);
});

it('会话清单与各条标题都没变时，派生出来的还是上一份数组', () => {
  const sessions = [
    { sessionId: 's1', workspaceId: 'w', phase: 'idle' as const, pendingRequests: [] },
    { sessionId: 's2', workspaceId: 'w', phase: 'idle' as const, pendingRequests: [] },
  ];
  const first = titledSessions(sessions, {});
  expect(titledSessions(sessions, {})).toBe(first);
});

it('插件页的文件候选不随每一帧重算——三页各算一遍更是白做', async () => {
  const host = createFakeHost();
  render(<App bridge={host} />);
  await waitFor(() => expect(document.querySelector('[data-sidebar="true"]')).not.toBeNull());
  // 第一帧会让应用跟到这条会话上（没有当前任务时），那一次换会话该重算；从第二帧起数。
  act(() => {
    host.emit({ type: 'frame', sessionId: 's9', frame: delta(1) } as never);
  });
  referenceFiles.count = 0;
  referenceFiles.composer = 0;
  for (let seq = 2; seq <= 6; seq += 1) {
    act(() => {
      host.emit({ type: 'frame', sessionId: 's9', frame: delta(seq) } as never);
    });
  }
  expect(referenceFiles.count).toBe(0);
  // 输入区那一份候选同理：它随根组件每帧重渲，文件与产物表都没变。
  expect(referenceFiles.composer).toBe(0);
});

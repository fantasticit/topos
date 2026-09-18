/**
 * **命令面板关着时什么都不算；开着时只算画得出来的那几样。**
 *
 * 面板常驻挂载在根组件下，随每一帧重渲。从前它的全部派生都排在「关着就不画」之前：
 * 关着时每帧照样把全部任务逐条解析标题、排序两遍，再按工作区各数一遍任务。开着而没有
 * 关键词时，还要为一行根本不显示的计数把任务与文件整套再算一遍。判据数的是排序与
 * 标题解析的调用次数。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import type { UiSession } from '@/features/conversation/model/index.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';

const counts = vi.hoisted(() => ({ sort: 0, mention: 0 }));

vi.mock('@/shared/lib/recency.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/lib/recency.js')>();
  return {
    ...actual,
    byRecency: (...args: Parameters<typeof actual.byRecency>) => {
      counts.sort += 1;
      return actual.byRecency(...args);
    },
  };
});

vi.mock('@/shared/lib/mention.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/lib/mention.js')>();
  return {
    ...actual,
    mentionPlainText: (...args: Parameters<typeof actual.mentionPlainText>) => {
      counts.mention += 1;
      return actual.mentionPlainText(...args);
    },
  };
});

const { CommandPalette } = await import('@/features/command-palette/ui/CommandPalette.js');

afterEach(() => {
  cleanup();
  counts.sort = 0;
  counts.mention = 0;
});

const SESSIONS: readonly UiSession[] = Array.from({ length: 30 }, (_, index) => ({
  sessionId: `s-${String(index)}`,
  workspaceId: 'w-1',
  phase: 'idle',
  pendingRequests: [],
  title: `任务 ${String(index)}`,
  createdAt: index,
}));
const WORKSPACES = [{ id: 'w-1', name: '绩效中台' }];
const FILES = [{ id: 'f-1', name: '说明.md', workspaceId: 'w-1' }];

function harness(open: boolean) {
  let bump = (): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    bump = () => setTick((value) => value + 1);
    return (
      <div data-tick={tick}>
        <CommandPalette
          open={open}
          shortcuts={DEFAULT_APP_SHORTCUTS}
          workspaceId="w-1"
          sessions={SESSIONS}
          workspaces={WORKSPACES}
          files={FILES}
          busy={false}
          scheme="light"
          onAction={() => undefined}
          onClose={() => undefined}
        />
      </div>
    );
  }
  render(<Parent />);
  return () => act(() => bump());
}

it('关着时，父组件重渲一次都不排序、不解析标题', () => {
  const bump = harness(false);
  counts.sort = 0;
  counts.mention = 0;
  bump();
  bump();
  expect(counts.sort).toBe(0);
  expect(counts.mention).toBe(0);
});

it('开着、没有关键词时，每渲染一次只排一次序，也不逐条解析标题', () => {
  const bump = harness(true);
  counts.sort = 0;
  counts.mention = 0;
  bump();
  expect(counts.sort).toBeLessThanOrEqual(1);
  expect(counts.mention).toBe(0);
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

import { taskContentSearch } from '@/app/composition/WorkspacePalette.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import { CommandPalette } from '@/features/command-palette/index.js';
import {
  paletteViewOf,
  type PaletteInput,
} from '@/features/command-palette/model/palette-results.js';
import { DEFAULT_APP_SHORTCUTS } from '@/features/preferences/model/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

afterEach(cleanup);

/**
 * 命令面板接入宿主正文搜索：标题没命中、正文命中的任务也要出现在任务那一组，排在
 * 标题命中之后、不重复、不越出当前范围。判据看行标识（`task:<id>`），不看文案。
 */
function session(sessionId: string, title: string, workspaceId = 'w1'): UiSession {
  return { sessionId, workspaceId, title, phase: 'idle', pendingRequests: [] };
}

const SESSIONS = [
  session('s1', '甲任务 关键词'),
  session('s2', '乙任务'),
  session('s3', '丙任务'),
  session('s4', '丁任务', 'w2'),
];

function input(overrides: Partial<PaletteInput>): PaletteInput {
  return {
    query: '关键词',
    scope: 'all',
    workspaceId: 'w1',
    allWorkspaces: false,
    sessions: SESSIONS,
    workspaces: [],
    files: [],
    commands: [],
    ...overrides,
  };
}

function taskIds(view: ReturnType<typeof paletteViewOf>): string[] {
  return (view.groups.find((group) => group.id === 'task')?.items ?? []).map((item) => item.id);
}

describe('命令面板的正文命中', () => {
  it('正文命中的任务排在标题命中之后，同一任务不重复，范围外与未知任务不出行', () => {
    const view = paletteViewOf(
      input({
        contentHits: [
          { workspaceId: 'w1', sessionId: 's1', snippet: '标题已命中的任务' },
          { workspaceId: 'w1', sessionId: 's3', snippet: '这里提到关键词' },
          { workspaceId: 'w1', sessionId: 's3', snippet: '第二处关键词' },
          { workspaceId: 'w2', sessionId: 's4', snippet: '别的工作区里的关键词' },
          { workspaceId: 'w1', sessionId: 'gone', snippet: '清单里没有的任务' },
        ],
      }),
    );
    expect(taskIds(view)).toEqual(['task:s1', 'task:s3']);
    expect(view.counts.task).toBe(2);
    const wide = paletteViewOf(
      input({
        allWorkspaces: true,
        contentHits: [{ workspaceId: 'w2', sessionId: 's4', snippet: '别的工作区里的关键词' }],
      }),
    );
    expect(taskIds(wide)).toEqual(['task:s1', 'task:s4']);
  });

  it('没有正文命中时只按标题匹配', () => {
    expect(taskIds(paletteViewOf(input({})))).toEqual(['task:s1']);
  });

  it('面板输入停顿后去宿主搜正文，命中的任务出现在结果里；搜索失败时标题匹配照常', async () => {
    const search = vi.fn(async () => [{ workspaceId: 'w1', sessionId: 's2', snippet: '关键词' }]);
    const props = {
      open: true,
      shortcuts: DEFAULT_APP_SHORTCUTS,
      workspaceId: 'w1',
      sessions: SESSIONS,
      workspaces: [],
      files: [],
      busy: false,
      scheme: 'light' as const,
      onClose: () => undefined,
      onAction: () => undefined,
    };
    const view = render(<CommandPalette {...props} searchContent={search} />);
    const field = view.container.ownerDocument.querySelector('input');
    expect(field).not.toBeNull();
    act(() => {
      fireEvent.change(field!, { target: { value: '关键词' } });
    });
    await waitFor(() =>
      expect(view.baseElement.querySelector('[data-palette-row="task:s2"]')).not.toBeNull(),
    );
    expect(search).toHaveBeenLastCalledWith('关键词', ['w1']);
    expect(view.baseElement.querySelector('[data-palette-row="task:s1"]')).not.toBeNull();
    cleanup();

    const failing = vi.fn(async () => {
      throw new Error('宿主不可用');
    });
    const again = render(<CommandPalette {...props} searchContent={failing} />);
    act(() => {
      fireEvent.change(again.container.ownerDocument.querySelector('input')!, {
        target: { value: '关键词' },
      });
    });
    await waitFor(() => expect(failing).toHaveBeenCalled());
    expect(again.baseElement.querySelector('[data-palette-row="task:s1"]')).not.toBeNull();
    expect(again.baseElement.querySelector('[data-palette-row="task:s2"]')).toBeNull();
  });

  it('接线层把宿主命中翻成任务位置与原文片段，并按范围传工作区', async () => {
    const call = vi.fn(async () => ({
      items: [
        {
          ref: { workspaceId: 'w1', sessionId: 's2' },
          anchor: { seq: 1 },
          snippet: '片段',
          role: 'user',
        },
      ],
    }));
    const bridge = { call } as unknown as HostBridge;
    const search = taskContentSearch(bridge);
    expect(await search('词', ['w1'])).toEqual([
      { workspaceId: 'w1', sessionId: 's2', snippet: '片段' },
    ]);
    expect(call).toHaveBeenLastCalledWith('history.search', {
      query: '词',
      pageSize: 100,
      workspaceIds: ['w1'],
    });
    await search('词', undefined);
    expect(call).toHaveBeenLastCalledWith('history.search', { query: '词', pageSize: 100 });
  });
});

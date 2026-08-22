/**
 * **Wire**：`ActiveDock` 真的接进了 `App` 的对话页，不是一个只有单测认识的孤儿组件
 * （`rules/tdd-workflow.md`「Wire 阶段」）。挂载点是 `Shell` 里 `.stage` 内、
 * `state.route === 'transcript'` 那个分支，见 `src/App.tsx`。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import type { GuiRow } from '@/transcript-model.js';

afterEach(cleanup);

const runningTask: GuiRow = {
  id: 'task-1',
  kind: 'task',
  seq: 1,
  frozen: false,
  preview: '注册插件',
  status: 'in_progress',
};

describe('活跃条目浮坞接进对话页', () => {
  it('转录页且有活跃条目时，面板挂在 App 渲染出的 DOM 里', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{ lastSeq: 1, seen: new Set<string>(), rows: [runningTask] }}
      />,
    );
    expect(document.querySelector('[data-active-dock], [data-active-dock-badge]')).not.toBeNull();
  });

  it('转录页没有活跃条目时不出现面板', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: [{ ...runningTask, status: 'completed' }],
        }}
      />,
    );
    expect(document.querySelector('[data-active-dock], [data-active-dock-badge]')).toBeNull();
  });

  it('不在转录页时不出现面板，哪怕转录里有活跃条目', () => {
    render(
      <App
        initial={{ ...initialState(), route: 'library', currentSessionId: 'a' }}
        transcript={{ lastSeq: 1, seen: new Set<string>(), rows: [runningTask] }}
      />,
    );
    expect(document.querySelector('[data-active-dock], [data-active-dock-badge]')).toBeNull();
  });
});

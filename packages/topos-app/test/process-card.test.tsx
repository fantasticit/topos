import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProcessCard } from '@/ProcessCard.js';
import { applyFrame, emptyTranscript, type GuiRow } from '@/transcript-model.js';
import type { ServerFrame } from '@topos/core/protocol';

afterEach(cleanup);

function eventFrame(seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 1, runId: 'r', seq, ts: seq, kind: 'event', event } as ServerFrame;
}

const startedRoot = eventFrame(1, {
  type: 'subagent.started',
  id: 'root',
  expert: 'planner',
  mode: 'one-shot',
  task: '定方案',
});

const startedChild = eventFrame(2, {
  type: 'subagent.started',
  id: 'child',
  parentId: 'root',
  expert: 'researcher',
  mode: 'one-shot',
  task: '查端点',
});

const statusFrame = eventFrame(3, {
  type: 'subagent.status',
  id: 'placeholder',
  status: 'running',
});

const subagentRow: GuiRow = {
  id: 'subagent-child',
  kind: 'subagent',
  seq: 1,
  frozen: false,
  name: 'researcher',
  preview: 'inspect',
  status: 'running',
};

describe('子代理投影', () => {
  it('子代理按 parentId 挂树，interrupted 不是 failed', () => {
    let state = applyFrame(emptyTranscript(), startedRoot);
    state = applyFrame(state, startedChild); // parentId: root
    state = applyFrame(state, {
      ...statusFrame,
      event: { type: 'subagent.status', id: 'child', status: 'interrupted' },
    });
    expect(state.rows.find((row) => row.id === 'subagent-child')?.parentId).toBe('root');
    expect(state.rows.find((row) => row.id === 'subagent-child')?.status).toBe('interrupted');
  });

  it('started 写入 name=expert、preview=task', () => {
    const state = applyFrame(emptyTranscript(), startedChild);
    const row = state.rows.find((item) => item.id === 'subagent-child');
    expect(row?.name).toBe('researcher');
    expect(row?.preview).toBe('查端点');
  });

  it('report 写入 preview=summary 与 locator', () => {
    let state = applyFrame(emptyTranscript(), startedChild);
    state = applyFrame(
      state,
      eventFrame(4, {
        type: 'subagent.report',
        id: 'child',
        status: 'completed',
        summary: '结论：三处调用点',
        locator: 'sha256:9f2b',
      }),
    );
    const row = state.rows.find((item) => item.id === 'subagent-child');
    expect(row?.preview).toBe('结论：三处调用点');
    expect(row?.locator).toBe('sha256:9f2b');
  });
});

describe('过程卡片', () => {
  it('过程区按 kind 分卡，subagent 不再空标签', () => {
    render(<ProcessCard row={subagentRow} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'running',
    );
    const title = document.querySelector('[data-process-title]');
    expect(title?.getAttribute('data-process-title')).toBe('researcher');
  });

  it('缺专家名时标题回退到 preview，不把唯一正文藏进空 details', () => {
    render(<ProcessCard row={{ ...subagentRow, name: undefined }} />);
    const title = document.querySelector('[data-process-title]');
    expect(title?.getAttribute('data-process-title')).toBe('inspect');
    expect(document.querySelector('details')).toBeNull();
  });

  it('专家名和 preview 都缺时标题回退到标识', () => {
    render(
      <ProcessCard
        row={{ ...subagentRow, name: undefined, preview: undefined, id: 'subagent-child' }}
      />,
    );
    expect(document.querySelector('[data-process-title]')?.getAttribute('data-process-title')).toBe(
      'subagent-child',
    );
  });

  it('任务卡保留焦点标记', () => {
    render(
      <ProcessCard
        row={{
          id: 'task-t1',
          kind: 'task',
          seq: 1,
          frozen: false,
          preview: '注册插件',
          status: 'in_progress',
          focused: true,
        }}
      />,
    );
    expect(document.querySelector('[data-row="task"]')?.getAttribute('data-work-focus')).toBe(
      'true',
    );
  });

  it('interrupted 与 failed 分值', () => {
    const { unmount } = render(<ProcessCard row={{ ...subagentRow, status: 'interrupted' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'interrupted',
    );
    unmount();
    render(<ProcessCard row={{ ...subagentRow, status: 'failed' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-status')).toBe(
      'failed',
    );
  });

  it('有 locator 才渲染打开资料库入口', () => {
    const onOpenLibrary = vi.fn();
    render(
      <ProcessCard
        row={{ ...subagentRow, locator: 'sha256:9f2b' }}
        onOpenLibrary={onOpenLibrary}
      />,
    );
    const open = document.querySelector('[data-open-library]');
    expect(open).not.toBeNull();
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-locator')).toBe(
      'sha256:9f2b',
    );
    fireEvent.click(open as HTMLElement);
    expect(onOpenLibrary).toHaveBeenCalledTimes(1);
  });

  it('没有 locator 不装成可点', () => {
    render(<ProcessCard row={subagentRow} onOpenLibrary={() => undefined} />);
    expect(document.querySelector('[data-open-library]')).toBeNull();
    expect(
      document.querySelector('[data-row="subagent"]')?.getAttribute('data-locator'),
    ).toBeNull();
  });

  it('子卡带 data-parent，不解析 id', () => {
    render(<ProcessCard row={{ ...subagentRow, parentId: 'root' }} />);
    expect(document.querySelector('[data-row="subagent"]')?.getAttribute('data-parent')).toBe(
      'root',
    );
  });
});

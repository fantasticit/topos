import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

/*
 * 守的不变量（U02）：处理记录在运行中与完成后是同一条动作档导轨——缺省展开、行与成员
 * 不变、完成时只换头部摘要；同类合并；证据同时只开一条；行 ↑↓ / Enter 且焦点留在行上；
 * 头部收起整段并按轮记住；「跳到失败步骤」展开并聚焦失败行；停止相位。
 * 只看结构属性，不看文案。
 */
afterEach(cleanup);

let turn = 0;

function tool(id: string, name: string, summary: string, status: string, preview?: string): GuiRow {
  return {
    id,
    kind: 'tool',
    seq: 0,
    name,
    summary,
    status,
    frozen: status !== 'running',
    ...(preview === undefined ? {} : { preview }),
  };
}

function setup(
  tools: readonly GuiRow[],
  options: { phase?: 'running' | 'idle'; tail?: GuiRow[] } = {},
) {
  turn += 1;
  const prefix = `t${String(turn)}-`;
  const rename = (row: GuiRow): GuiRow => ({ ...row, id: prefix + row.id });
  const rowsOf = (list: readonly GuiRow[], tail: readonly GuiRow[] = []): GuiRow[] => [
    { id: `${prefix}user`, kind: 'text', role: 'user', text: '整理安装文档', seq: 1, frozen: true },
    ...list.map(rename),
    ...tail.map(rename),
  ];
  const pane = (
    list: readonly GuiRow[],
    phase: 'running' | 'idle',
    tail: readonly GuiRow[] = [],
  ) => {
    const rows = rowsOf(list, tail);
    return (
      <TranscriptPane
        transcript={{ rows, lastSeq: rows.length, seen: new Set<string>() }}
        session={{ sessionId: 's1', workspaceId: 'w1', phase, pendingRequests: [] }}
      />
    );
  };
  const view = render(pane(tools, options.phase ?? 'idle', options.tail));
  const q = (selector: string) => view.container.querySelector<HTMLElement>(selector);
  const all = (selector: string) => [...view.container.querySelectorAll<HTMLElement>(selector)];
  const lines = () =>
    all('[data-rail-line]').map((line) => ({
      key: line.dataset.railLine,
      members: line.querySelectorAll('[data-row="tool"]').length,
    }));
  return {
    view,
    q,
    all,
    lines,
    prefix,
    rerender: (list: readonly GuiRow[], phase: 'running' | 'idle', tail: readonly GuiRow[] = []) =>
      view.rerender(pane(list, phase, tail)),
    remount: () => {
      view.unmount();
      return render(pane(tools, options.phase ?? 'idle', options.tail));
    },
  };
}

it('运行中缺省展开到动作档，完成时行与成员不变、只换头部相位', () => {
  const running = [
    tool('a', 'read', 'package.json', 'completed'),
    tool('b', 'read', 'README.md', 'completed'),
    tool('c', 'exec', 'pnpm test', 'running'),
  ];
  const fixture = setup(running, { phase: 'running' });
  const header = fixture.q('[data-turn-process-summary]');
  expect(header?.getAttribute('aria-expanded')).toBe('true');
  expect(fixture.q('[data-turn-process-group]')?.dataset.railPhase).toBe('running');
  const before = fixture.lines();
  // 同类相邻并成一行：两次读取一行，执行命令一行。
  expect(before.map((line) => line.members)).toEqual([2, 1]);
  expect(fixture.q('[data-rail-line-mark="running"]')).not.toBeNull();
  const done = running.map((row) =>
    row.id === 'c' ? { ...row, status: 'completed', frozen: true } : row,
  );
  fixture.rerender(done, 'idle');
  expect(fixture.q('[data-turn-process-group]')?.dataset.railPhase).toBe('done');
  expect(fixture.lines()).toEqual(before);
  expect(fixture.q('[data-turn-process-summary]')?.dataset.processSteps).toBe('3');
  // 成功是缺省，不摆任何行尾标记。
  expect(fixture.all('[data-rail-mark]')).toHaveLength(0);
});

it('证据缺省不展开，同时只开一条；↑↓ 移动、Enter 展开，焦点留在行上', () => {
  const fixture = setup([
    tool('a', 'exec', 'git status', 'completed', 'On branch main'),
    tool('b', 'read', 'README.md', 'completed', '# 安装'),
  ]);
  const heads = fixture.all('[data-rail-line-head]');
  expect(heads).toHaveLength(2);
  expect(heads.map((head) => head.tabIndex)).toEqual([0, -1]);
  expect(fixture.all('[data-rail-evidence]')).toHaveLength(0);
  fireEvent.click(heads[0]!);
  expect(fixture.all('[data-rail-evidence="open"]')).toHaveLength(1);
  act(() => heads[0]!.focus());
  fireEvent.keyDown(heads[0]!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(heads[1]);
  fireEvent.keyDown(heads[1]!, { key: 'Enter' });
  const open = fixture.all('[data-rail-evidence="open"]');
  expect(open).toHaveLength(1);
  expect(heads[1]!.closest('[data-rail-line]')?.contains(open[0]!)).toBe(true);
  expect(heads[0]!.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(heads[1]);
  // 上一条进入收起动画，动画放完才卸载。
  const leaving = fixture.q('[data-rail-evidence="leaving"]');
  expect(leaving).not.toBeNull();
  fireEvent.animationEnd(leaving!);
  expect(fixture.q('[data-rail-evidence="leaving"]')).toBeNull();
});

it('头部收起整段并按轮记住：滚出视口重挂后仍是收起', () => {
  const fixture = setup([tool('a', 'exec', 'git status', 'completed', 'On branch main')]);
  const header = fixture.q('[data-turn-process-summary]')!;
  fireEvent.keyDown(header, { key: 'Enter' });
  expect(header.getAttribute('aria-expanded')).toBe('false');
  expect(fixture.q('[data-turn-process-content]')).toBeNull();
  const again = fixture.remount();
  expect(
    again.container.querySelector('[data-turn-process-summary]')?.getAttribute('aria-expanded'),
  ).toBe('false');
  expect(again.container.querySelector('[data-turn-process-content]')).toBeNull();
});

it('有失败时头部给出失败数；跳到失败步骤会展开整段、打开并聚焦失败那一行', () => {
  const fixture = setup([
    tool('a', 'exec', 'git status', 'completed', 'On branch main'),
    tool('b', 'exec', 'pnpm test', 'failed', 'FAIL test/install.test.ts'),
    tool('c', 'edit', 'docs/install.md', 'completed'),
  ]);
  expect(fixture.q('[data-rail-failed]')?.dataset.railFailed).toBe('1');
  expect(fixture.all('[data-rail-mark="failed"]')).toHaveLength(1);
  fireEvent.click(fixture.q('[data-turn-process-summary]')!);
  expect(fixture.q('[data-turn-process-content]')).toBeNull();
  act(() => {
    fireEvent.click(fixture.q('[data-rail-jump-failed]')!);
  });
  const failedLine = fixture.q(`[data-rail-line="${fixture.prefix}b"]`);
  expect(failedLine?.dataset.railOpen).toBe('true');
  expect(document.activeElement).toBe(failedLine?.querySelector('[data-rail-line-head]'));
});

it('用户停止后是停止相位，导轨照旧', () => {
  const settlement: GuiRow = {
    id: 'end',
    kind: 'notice',
    seq: 0,
    frozen: true,
    runStatus: 'interrupted',
    durationMs: 42_000,
  };
  const fixture = setup([tool('a', 'exec', 'git status', 'completed')], { tail: [settlement] });
  expect(fixture.q('[data-turn-process-group]')?.dataset.railPhase).toBe('stopped');
  expect(fixture.q('[data-turn-process-summary] [data-assistant-duration]')).not.toBeNull();
  // 耗时只摆在处理记录头部一处。
  expect(fixture.all('[data-assistant-duration]')).toHaveLength(1);
  expect(fixture.lines()).toHaveLength(1);
});

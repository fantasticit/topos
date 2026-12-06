import { describe, expect, it } from 'vitest';
import {
  railEntriesOf,
  railPhaseOf,
  railSummaryOf,
} from '@/features/conversation/model/transcript/process-rail.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/*
 * 守的不变量（U02）：处理记录的动作档导轨——同标题、同档、都有摘要的相邻动作并成一行；
 * 进行中与成功同档，一步跑完时留在原行（运行中到完成，行数与每行归属不变）；失败与其余
 * 终态各自成行；非动作行（提示、插件卡）成段交回调用方。
 */
function tool(id: string, name: string, summary: string | undefined, status?: string): GuiRow {
  return {
    id,
    kind: 'tool',
    seq: 0,
    name,
    frozen: status !== undefined && status !== 'running',
    ...(summary === undefined ? {} : { summary }),
    ...(status === undefined ? {} : { status }),
  };
}

const keysOf = (rows: readonly GuiRow[]) =>
  railEntriesOf(rows).map((entry) => entry.rows.map((row) => row.id));

describe('railEntriesOf', () => {
  it('同类相邻且都有摘要的动作并成一行，标题不同就换行', () => {
    const rows = [
      tool('a', 'read', 'package.json', 'completed'),
      tool('b', 'read', 'README.md', 'completed'),
      tool('c', 'exec', 'git status', 'completed'),
      tool('d', 'read', 'docs/install.md', 'completed'),
    ];
    expect(keysOf(rows)).toEqual([['a', 'b'], ['c'], ['d']]);
  });

  it('运行中到完成：行数与每行的成员不变', () => {
    const running = [
      tool('a', 'exec', 'git status', 'completed'),
      tool('b', 'exec', 'pnpm -v', 'running'),
    ];
    const done = [
      tool('a', 'exec', 'git status', 'completed'),
      tool('b', 'exec', 'pnpm -v', 'completed'),
    ];
    expect(keysOf(running)).toEqual(keysOf(done));
    expect(railEntriesOf(running).map((entry) => entry.key)).toEqual(
      railEntriesOf(done).map((entry) => entry.key),
    );
    const marks = railEntriesOf(running).map((entry) => entry.kind === 'action' && entry.mark);
    expect(marks).toEqual(['running']);
  });

  it('失败一步单独成行并标出；没有摘要的不合并', () => {
    const rows = [
      tool('a', 'exec', 'git status', 'completed'),
      tool('b', 'exec', 'pnpm test', 'failed'),
      tool('c', 'exec', undefined, 'completed'),
      tool('d', 'exec', undefined, 'completed'),
    ];
    expect(keysOf(rows)).toEqual([['a'], ['b'], ['c'], ['d']]);
    const entries = railEntriesOf(rows);
    expect(entries.map((entry) => entry.kind === 'action' && entry.mark)).toEqual([
      'none',
      'failed',
      'none',
      'none',
    ]);
  });

  it('非动作行成段交回调用方，并把前后动作隔开', () => {
    const notice: GuiRow = { id: 'n', kind: 'notice', seq: 0, frozen: true, status: 'info' };
    const rows = [tool('a', 'read', 'x', 'completed'), notice, tool('b', 'read', 'y', 'completed')];
    expect(railEntriesOf(rows).map((entry) => entry.kind)).toEqual(['action', 'other', 'action']);
  });
});

describe('railPhaseOf / railSummaryOf', () => {
  it('停止优先于回复中；回复中为运行，其余为完成', () => {
    expect(railPhaseOf({ replying: true, cancelled: false, runStatus: undefined })).toBe('running');
    expect(railPhaseOf({ replying: false, cancelled: false, runStatus: 'ok' })).toBe('done');
    expect(railPhaseOf({ replying: false, cancelled: false, runStatus: 'interrupted' })).toBe(
      'stopped',
    );
    expect(railPhaseOf({ replying: false, cancelled: true, runStatus: undefined })).toBe('stopped');
  });

  it('步数只数工具，失败数单独计', () => {
    const think: GuiRow = { id: 't', kind: 'think', seq: 0, frozen: true };
    const rows = [
      think,
      tool('a', 'exec', 'git status', 'completed'),
      tool('b', 'exec', 'pnpm test', 'failed'),
    ];
    expect(railSummaryOf(rows, 'done')).toEqual({ phase: 'done', steps: 2, failed: 1 });
  });
});

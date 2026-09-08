import { describe, expect, it } from 'vitest';

import {
  paletteCounts,
  paletteExtras,
  paletteGroups,
  type PaletteInput,
} from '@/features/command-palette/model/palette-results.js';
import type { PaletteItem } from '@/features/command-palette/model/palette-types.js';
import type { UiSession } from '@/features/conversation/model/index.js';

function session(one: Partial<UiSession> & { sessionId: string }): UiSession {
  return {
    workspaceId: 'w-1',
    phase: 'idle',
    pendingRequests: [],
    ...one,
  };
}

const COMMANDS: readonly PaletteItem[] = [
  {
    id: 'command:new-task',
    kind: 'command',
    section: 'task',
    title: '开始新任务',
    action: { type: 'new-task' },
  },
  {
    id: 'command:settings',
    kind: 'command',
    section: 'interface',
    title: '打开设置',
    action: { type: 'open-settings' },
  },
];

const input: PaletteInput = {
  query: '',
  scope: 'all',
  workspaceId: 'w-1',
  allWorkspaces: false,
  sessions: [
    session({ sessionId: 's-1', title: '季度绩效评语汇总', createdAt: 300, phase: 'needs-input' }),
    session({ sessionId: 's-2', title: '成本归因分析', createdAt: 200 }),
    session({ sessionId: 's-3', title: '绩效考核初评意见', createdAt: 100 }),
    session({
      sessionId: 's-9',
      title: '别的工作区里的绩效表',
      workspaceId: 'w-2',
      createdAt: 400,
    }),
  ],
  workspaces: [
    { id: 'w-1', name: '绩效中台' },
    { id: 'w-2', name: '供应链' },
  ],
  files: [
    { id: 'f-1', name: '绩效校准说明.md', workspaceId: 'w-1' },
    { id: 'f-2', name: '预算模板.xlsx', workspaceId: 'w-1' },
  ],
  commands: COMMANDS,
};

const ids = (groups: readonly { id: string }[]) => groups.map((group) => group.id);
const itemIds = (groups: readonly { id: string; items: readonly PaletteItem[] }[], id: string) =>
  groups.find((group) => group.id === id)?.items.map((item) => item.id) ?? [];

describe('结果分组', () => {
  it('空查询给快捷操作与最近任务，最近任务只列当前工作区且新的在前', () => {
    const groups = paletteGroups(input);
    expect(ids(groups)).toEqual(['quick', 'recent']);
    expect(itemIds(groups, 'recent')).toEqual(['task:s-1', 'task:s-2', 'task:s-3']);
  });

  it('当前工作区一条任务都没有时不摆一个空的最近任务分组', () => {
    expect(ids(paletteGroups({ ...input, sessions: [] }))).toEqual(['quick']);
  });

  it('有查询时按固定顺序分组，空的那一组不出现', () => {
    expect(ids(paletteGroups({ ...input, query: '绩效' }))).toEqual([
      'task',
      'command',
      'file',
      'workspace',
    ]);
    expect(ids(paletteGroups({ ...input, query: '预算' }))).toEqual(['command', 'file']);
  });

  it('匹配大小写不敏感，且首尾空白不参与匹配', () => {
    expect(itemIds(paletteGroups({ ...input, query: '  XLSX  ' }), 'file')).toEqual(['file:f-2']);
  });

  it('查询非空时命令组带一条「以这句话开始新任务」，排在匹配到的命令之后', () => {
    const groups = paletteGroups({ ...input, query: '绩效' });
    expect(itemIds(groups, 'command')).toEqual(['command:new-task-with']);
    expect(groups.find((group) => group.id === 'command')?.items[0]?.action).toEqual({
      type: 'new-task-with',
      text: '绩效',
    });
  });

  it('单看命令时按子分组排列，空的子分组不出现', () => {
    expect(ids(paletteGroups({ ...input, scope: 'command' }))).toEqual([
      'command:task',
      'command:interface',
    ]);
  });

  it('范围筛选只留那一组，命令范围里不再追加以查询开始新任务之外的东西', () => {
    expect(ids(paletteGroups({ ...input, query: '绩效', scope: 'task' }))).toEqual(['task']);
    expect(ids(paletteGroups({ ...input, query: '绩效', scope: 'workspace' }))).toEqual([
      'workspace',
    ]);
  });

  it('范围扩大到全部工作区后，别的工作区的任务也进来并标出它属于哪里', () => {
    const groups = paletteGroups({ ...input, query: '绩效', allWorkspaces: true });
    expect(itemIds(groups, 'task')).toEqual(['task:s-9', 'task:s-1', 'task:s-3']);
    expect(groups.find((group) => group.id === 'task')?.items[0]?.subtitle).toBe('供应链');
  });

  it('芯片计数按范围各算各的；「以这句话开始新任务」不算一条结果', () => {
    expect(paletteCounts({ ...input, query: '绩效' })).toEqual({
      all: 4,
      task: 2,
      command: 0,
      file: 1,
      workspace: 1,
    });
  });

  it('一条都没命中时计数是 0——不能一边说「1 项结果」一边说「未找到」', () => {
    expect(paletteCounts({ ...input, query: '离职交接清单模板' }).all).toBe(0);
  });

  it('吸底区在当前工作区档给出扩大范围，扩大之后不再重复给', () => {
    expect(paletteExtras({ ...input, query: '绩效' }).map((item) => item.action.type)).toEqual([
      'expand-scope',
    ]);
    expect(paletteExtras({ ...input, query: '绩效', allWorkspaces: true })).toEqual([]);
    expect(paletteExtras(input)).toEqual([]);
  });
});

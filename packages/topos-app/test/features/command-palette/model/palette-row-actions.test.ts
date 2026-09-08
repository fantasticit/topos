import { describe, expect, it } from 'vitest';

import { rowActions } from '@/features/command-palette/model/palette-row-actions.js';
import type { PaletteItem } from '@/features/command-palette/model/palette-types.js';

const task: PaletteItem = {
  id: 'task:s-1',
  kind: 'task',
  title: '季度绩效评语汇总',
  workspaceId: 'w-1',
  action: { type: 'open-session', sessionId: 's-1' },
};

describe('行内动作表', () => {
  it('任务行给出四条动作，主动作在最前、破坏性动作在最后', () => {
    const actions = rowActions(task);
    expect(actions.map((one) => one.action.type)).toEqual([
      'open-session',
      'focus-sidebar-session',
      'select-workspace',
      'archive-session',
    ]);
    expect(actions.at(-1)?.danger).toBe(true);
  });

  it('任务行不知道自己属于哪个工作区时，不给「切换到它所在的工作区」', () => {
    expect(rowActions({ ...task, workspaceId: undefined }).map((one) => one.action.type)).toEqual([
      'open-session',
      'focus-sidebar-session',
      'archive-session',
    ]);
  });

  it('文件行与工作区行各有各的一组', () => {
    expect(
      rowActions({
        id: 'file:f-1',
        kind: 'file',
        title: '绩效校准说明.md',
        action: { type: 'open-file', fileId: 'f-1' },
      }).map((one) => one.action.type),
    ).toEqual(['open-file', 'reveal-file']);
    expect(
      rowActions({
        id: 'workspace:w-1',
        kind: 'workspace',
        title: '绩效中台',
        action: { type: 'select-workspace', workspaceId: 'w-1' },
      }).map((one) => one.action.type),
    ).toEqual(['select-workspace', 'reveal-workspace']);
  });

  it('命令没有更多动作——回车就是它的全部', () => {
    expect(
      rowActions({
        id: 'command:new-task',
        kind: 'command',
        title: '开始新任务',
        action: { type: 'new-task' },
      }),
    ).toEqual([]);
  });
});

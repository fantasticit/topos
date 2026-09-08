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
  it('别处的任务多一条「切换到它所在的工作区」，破坏性动作永远在最后', () => {
    const actions = rowActions(task, 'w-current');
    expect(actions.map((one) => one.action.type)).toEqual([
      'open-session',
      'select-workspace',
      'archive-session',
    ]);
    expect(actions.at(-1)?.danger).toBe(true);
  });

  it('就在当前工作区里的任务不给「切换过去」——按下去什么都不变', () => {
    expect(rowActions(task, 'w-1').map((one) => one.action.type)).toEqual([
      'open-session',
      'archive-session',
    ]);
  });

  it('不知道自己属于哪个工作区时同样不给', () => {
    expect(
      rowActions({ ...task, workspaceId: undefined }, 'w-1').map((one) => one.action.type),
    ).toEqual(['open-session', 'archive-session']);
  });

  it('别处的文件只给「在文件管理器中显示」——预览取内容走的是当前工作区那条路', () => {
    const elsewhere: PaletteItem = {
      id: 'file:f-9',
      kind: 'file',
      title: '别处的说明.md',
      workspaceId: 'w-2',
      action: { type: 'open-file', fileId: 'f-9', workspaceId: 'w-2' },
    };
    const actions = rowActions(elsewhere, 'w-1');
    expect(actions.map((one) => one.action.type)).toEqual(['reveal-file']);
    // 出处要一起交出去，否则宿主拿当前工作区去查这个 id。
    expect(actions[0]?.action).toEqual({ type: 'reveal-file', fileId: 'f-9', workspaceId: 'w-2' });
  });

  it('文件行与工作区行各有各的一组', () => {
    expect(
      rowActions(
        {
          id: 'file:f-1',
          kind: 'file',
          title: '绩效校准说明.md',
          workspaceId: 'w-1',
          action: { type: 'open-file', fileId: 'f-1', workspaceId: 'w-1' },
        },
        'w-1',
      ).map((one) => one.action.type),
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

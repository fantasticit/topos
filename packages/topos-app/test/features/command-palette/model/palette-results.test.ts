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
  filesTitle: '我的文件',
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

  it('不知道出处的文件行进不了当前工作区那一档——所以取数那头必须把出处盖上', () => {
    const orphan = { id: 'f-x', name: '绩效补充说明.md' };
    expect(itemIds(paletteGroups({ ...input, query: '绩效', files: [orphan] }), 'file')).toEqual(
      [],
    );
    expect(
      itemIds(
        paletteGroups({ ...input, query: '绩效', files: [{ ...orphan, workspaceId: 'w-1' }] }),
        'file',
      ),
    ).toEqual(['file:f-x']);
  });

  it('文件行记得自己来自哪个工作区——别处的文件靠它才定位得到', () => {
    const groups = paletteGroups({
      ...input,
      query: '绩效',
      allWorkspaces: true,
      files: [{ id: 'f-9', name: '别处的绩效台账.md', workspaceId: 'w-2' }],
    });
    const item = groups.find((group) => group.id === 'file')?.items[0];
    // 出处记在**行**上：预览按整行走，定位那一条由 `rowActions` 从行上取。
    expect(item?.workspaceId).toBe('w-2');
    expect(item?.action).toEqual({ type: 'open-file', fileId: 'f-9' });
  });

  it('每一组都有上限，计数仍报真实命中数——列表画不下不等于只有这么多', () => {
    const many = Array.from({ length: 60 }, (_, at) => ({
      id: `f-${String(at)}`,
      name: `绩效附件-${String(at)}.md`,
      workspaceId: 'w-1',
    }));
    const wide = { ...input, query: '绩效', files: many };
    expect(itemIds(paletteGroups(wide), 'file')).toHaveLength(50);
    expect(paletteCounts(wide).file).toBe(60);
  });

  it('芯片计数按范围各算各的；「以这句话开始新任务」不算一条结果', () => {
    expect(paletteCounts({ ...input, query: '绩效' })).toEqual({
      all: 4,
      // 芯片答"点进去能看到几行"：命令那一行是兜底的「以「绩效」开始新任务」。
      task: 2,
      command: 1,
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

describe('带引用的任务标题', () => {
  /**
   * 用户在面板里打的是他在屏幕上读到的那几个字。标题里的引用在事件里存的是
   * `@agent{claude|Claude Code}`，拿原文去匹配的话，「Claude Code」一条都搜不到，
   * 而能搜到的是没有人会去打的 `@agent{claude`。
   */
  const mentioned: PaletteInput = {
    ...input,
    sessions: [
      session({ sessionId: 's-m', title: '@agent{claude|Claude Code} 你好', createdAt: 9 }),
    ],
  };

  const titles = (query: string) =>
    paletteGroups({ ...mentioned, query })
      .flatMap((group) => group.items)
      .filter((item) => item.kind === 'task')
      .map((item) => item.id);

  it('打名字搜得到', () => {
    expect(titles('Claude Code')).toEqual(['task:s-m']);
  });

  it('打内部记法搜不到', () => {
    expect(titles('@agent{claude')).toEqual([]);
  });

  /**
   * 名字与后面那句话之间**在屏幕上是连着的**，在原文里隔着一个 `}`。这一条是拿原文
   * 匹配与拿人话匹配唯一分得开的正向形态——只断"打名字搜得到"分不开，因为原文里
   * 本来就抄着一份名字。
   */
  it('跨过芯片右边界的一段也搜得到', () => {
    const across: PaletteInput = {
      ...input,
      sessions: [session({ sessionId: 's-x', title: '@agent{claude|Claude Code}的报告' })],
    };

    expect(
      paletteGroups({ ...across, query: 'Code的' })
        .flatMap((group) => group.items)
        .map((item) => item.id),
    ).toContain('task:s-x');
  });

  it('搜到之后交出去的仍是原文，芯片要靠它才画得出来', () => {
    const found = paletteGroups({ ...mentioned, query: 'Claude Code' })
      .flatMap((group) => group.items)
      .find((item) => item.id === 'task:s-m');

    expect(found?.title).toBe('@agent{claude|Claude Code} 你好');
  });
});

describe('没有文件来源', () => {
  it('文件那一组不出现，不留一个恒为 0 的空洞', () => {
    const groups = paletteGroups({ ...input, filesTitle: undefined, query: '绩效' });

    expect(groups.map((group) => group.id)).not.toContain('file');
  });
});

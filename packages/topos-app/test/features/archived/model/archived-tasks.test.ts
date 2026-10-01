/**
 * 归档页那几条**派生**规则：怎么分组、怎么筛、标题缺席时写什么。
 *
 * 摆在纯函数里而不是组件里，因为它们各自都有一个"答不出"的分支，而那些分支正是
 * 会被画成假话的地方：没有标题的会话显示成裸 uuid、答不出归档时刻的排到最前面。
 */
import { describe, expect, it } from 'vitest';

import {
  archivedTitleOf,
  groupArchivedByWorkspace,
  matchArchived,
} from '@/features/archived/model/index.js';

const row = (over: Partial<Parameters<typeof archivedTitleOf>[0]> = {}) => ({
  sessionId: '8f3c1a2e-1111-2222-3333-444455556666',
  workspaceId: 'w1',
  ...over,
});

describe('标题降级', () => {
  it('有标题就用标题', () => {
    expect(archivedTitleOf(row({ title: '重做插件卡片' }))).toEqual({
      text: '重做插件卡片',
      untitled: false,
    });
  });

  it('没标题时给"未命名任务"加标识前八位，不摆裸 uuid', () => {
    const shown = archivedTitleOf(row());

    expect(shown.untitled).toBe(true);
    expect(shown.text).toContain('8f3c1a2e');
    expect(shown.text).not.toContain('444455556666');
  });
});

describe('搜索', () => {
  it('按标题匹配，且不分大小写', () => {
    expect(matchArchived(row({ title: 'Reader 插件' }), 'reader')).toBe(true);
    expect(matchArchived(row({ title: '资料插件' }), '连接器')).toBe(false);
  });

  it('空关键词一条不筛', () => {
    expect(matchArchived(row(), '   ')).toBe(true);
  });

  it('没有标题的那些按标识匹配——否则它们永远搜不到', () => {
    expect(matchArchived(row(), '8f3c1a2e')).toBe(true);
  });
});

describe('按工作区分组', () => {
  it('同一个工作区的收在一组，组的先后按第一次出现的顺序', () => {
    const groups = groupArchivedByWorkspace([
      row({ sessionId: 'a', workspaceId: 'w2' }),
      row({ sessionId: 'b', workspaceId: 'w1' }),
      row({ sessionId: 'c', workspaceId: 'w2' }),
    ]);

    expect(groups.map((one) => one.workspaceId)).toEqual(['w2', 'w1']);
    expect(groups[0]?.rows.map((one) => one.sessionId)).toEqual(['a', 'c']);
  });
});

describe('带引用的标题', () => {
  const mentioned = row({ title: '@agent{claude|Claude Code} 你好' });

  it('按屏幕上读到的名字搜得到', () => {
    expect(matchArchived(mentioned, 'Claude Code')).toBe(true);
  });

  it('内部记法不是可搜索文本', () => {
    expect(matchArchived(mentioned, '@agent{claude')).toBe(false);
  });

  /**
   * 名字与后面那句话之间**在屏幕上是连着的**，在原文里隔着一个 `}`。这一条是拿原文
   * 匹配与拿人话匹配唯一分得开的正向形态。
   */
  it('跨过芯片右边界的一段也搜得到', () => {
    expect(matchArchived(row({ title: '@agent{claude|Claude Code}的报告' }), 'Code的')).toBe(true);
  });
});

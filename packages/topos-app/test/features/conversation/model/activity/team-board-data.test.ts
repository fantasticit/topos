/**
 * 黑板那份数据形状自己的判据：**合并**与**未读**。
 *
 * ## 为什么单开一份
 *
 * `mergeBoard` 的「记录合并、游标整份换新」此前**一条用例都没有**：把
 * `cursor: incoming.cursor` 改成 `cursor: current.cursor`，本包全部用例照样绿。
 * 而增量刷新是活跃会话里**唯一**的刷新路径（整块重读只在换工作区 / 换会话 / 换团队
 * 那一下发生），因此那处退化的产线症状正是「未读永不回落」——也就是这一格换成游标
 * 之前那个坏计数器。
 *
 * ## 判据落在"未读数出来是多少"上，不落在"cursor 字段等于哪个对象"上
 *
 * 后者只钉住一次赋值；前者穿过 `unreadCountOf`，也就是屏幕上那个数字真正的来路。
 */
import { describe, expect, it } from 'vitest';

import {
  mergeBoard,
  unreadCountOf,
  type TeamBoardData,
} from '@/features/conversation/model/activity/team-board-data.js';

function entry(seq: number, topic: string): TeamBoardData['entries'][number] {
  return { seq, by: '阿岚', topic, content: `第 ${seq} 条`, at: seq };
}

/** 手里那一块 + 新拉回来的那一块 → 合并之后还有几条没看。 */
function unreadAfterMerge(current: TeamBoardData, incoming: TeamBoardData): number {
  const merged = mergeBoard(current, incoming);
  return unreadCountOf(merged.entries, merged.cursor);
}

describe('增量刷新把新拉回来的游标接住', () => {
  it('团长读过之后拉一次增量，未读回落——记录还在，没看的少了', () => {
    const current: TeamBoardData = { topics: ['t1'], entries: [entry(1, 't1')], cursor: {} };
    const incoming: TeamBoardData = {
      topics: ['t1'],
      entries: [entry(2, 't1')],
      cursor: { t1: 2 },
    };

    const merged = mergeBoard(current, incoming);

    // 两条记录一条不少（黑板只追加），而它们现在都读过了。
    expect([
      merged.entries.map((one) => one.seq),
      unreadCountOf(merged.entries, merged.cursor),
    ]).toEqual([[1, 2], 0]);
  });

  /**
   * **游标会退，逐主题取大的写法会把一次后退悄悄吞掉。**
   *
   * 记录只追加，游标却是**当前状态**：换一个人接手、显式重置，它都会往回走。
   * 写成 `{...current.cursor, ...incoming.cursor}`（逐主题取新）或逐主题取大，
   * 这条都红——而那两种写法看着都比「整份换新」更"稳妥"。
   */
  it('新拉回来的游标退了就跟着退，未读重新涨回来', () => {
    const current: TeamBoardData = {
      topics: ['t1'],
      entries: [entry(1, 't1'), entry(2, 't1')],
      cursor: { t1: 2 },
    };
    const incoming: TeamBoardData = { topics: ['t1'], entries: [], cursor: {} };

    expect(unreadAfterMerge(current, incoming)).toBe(2);
  });

  it('别的主题上的已读位置也一并换新，不是并进旧的那一份', () => {
    const current: TeamBoardData = {
      topics: ['t1', 't2'],
      entries: [entry(1, 't1'), entry(2, 't2')],
      cursor: { t1: 1, t2: 2 },
    };
    // 宿主每次都送**整份**游标；只带 t2 就是"t1 从没读过"。
    const incoming: TeamBoardData = { topics: ['t2'], entries: [], cursor: { t2: 2 } };

    expect(unreadAfterMerge(current, incoming)).toBe(1);
  });
});

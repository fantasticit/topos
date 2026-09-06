/**
 * **界面这一侧的两个游标构造点：`emptyBoard()` 与 `asBoard()`。**
 *
 * 未读的判据是全仓唯一的那一份（`@topos/plugin-team/cursor` 的 `unreadCountOf`），
 * 但**游标本身是界面自己造的**——空板一份、宿主回来的 JSON 认一份。两处只要有一处
 * 用了 `{}`，`Object.prototype` 就跟着进来：
 *
 *  - 主题是模型自由填的字符串（`blackboard_write` 只拒空串），`toString` /
 *    `constructor` / `__proto__` 都合法；
 *  - 查表拿到的是一个**函数**而不是 `undefined`，`seq > Function` 经 `NaN` 恒为 `false`；
 *  - 于是那条结论**从写下那一刻起永远算「已读」**，屏幕上不冒头、也没有任何一处报错。
 *
 * 运行时那一侧另有三处构造点与一道查表防线（`topos-plugin-team` 的
 * `test/blackboard-cursor.test.ts`）。这份守的是界面这两处：它们不在那个包里，
 * 那边的用例一条都扫不到。
 */
import { describe, expect, it } from 'vitest';

import { asBoard } from '@/features/conversation/data/activity/board-parse.js';
import {
  emptyBoard,
  unreadCountOf,
  type BoardEntry,
} from '@/features/conversation/model/activity/team-board-data.js';

/** 三个名字各走一条不同的路：函数、函数、以及会被原型 setter 吃掉的那个。 */
const POLLUTING = ['toString', 'constructor', '__proto__'];

function entriesOn(topics: readonly string[]): BoardEntry[] {
  return topics.map((topic, index) => ({
    seq: index + 1,
    by: '阿岚',
    topic,
    content: `第 ${index + 1} 条`,
    at: index + 1,
  }));
}

describe('游标不带原型', () => {
  it('空板：三条挂在原型名上的结论一条都不许算成已读', () => {
    const board = emptyBoard();

    expect(unreadCountOf(entriesOn(POLLUTING), board.cursor)).toBe(3);
  });

  it('宿主回来的一块板：没送水位的主题照样算未读', () => {
    const board = asBoard({
      topics: POLLUTING,
      entries: [],
      // 只给 `toString` 一个真水位，另外两个宿主一个字都没说。
      cursor: { toString: 1 },
    });

    // seq 1 已读（等于水位），另外两条没水位，全是未读。
    expect(unreadCountOf(entriesOn(POLLUTING), board.cursor)).toBe(2);
  });

  /**
   * **`__proto__` 走的是另一条路，因此单独钉一次。**
   *
   * 另外两个名字在查表那一层已经被 `Object.hasOwn` 兜住了（判据只有一份，
   * 在 `@topos/plugin-team/cursor`），所以就算这里退回 `{}` 也数得对。`__proto__` 不然：
   * 往带原型的对象上写这个键走的是原型的 setter，**赋值本身是空操作**——宿主送上来的
   * 那个水位会被安静地吞掉，这个主题从此永远算"一条都没读过"。方向是安全的（多看一遍），
   * 但屏幕上那个数字从此不对，且没有任何一处说得出为什么。
   */
  it('宿主送来的 `__proto__` 主题水位不许被吞掉', () => {
    // 字面量里的 `__proto__:` 是设原型的语法糖；要造一个**自有属性**只能走 JSON。
    const cursor: unknown = JSON.parse('{"__proto__":3}');
    const board = asBoard({ topics: ['__proto__'], entries: [], cursor });

    expect(unreadCountOf(entriesOn(['__proto__', 'x', 'y']), board.cursor)).toBe(2);
  });

  it('宿主那一格认不出时退化成「一条都没读过」，而不是「全部已读」', () => {
    const board = asBoard({ topics: [], entries: [], cursor: '坏了' });

    expect(unreadCountOf(entriesOn(POLLUTING), board.cursor)).toBe(3);
  });
});

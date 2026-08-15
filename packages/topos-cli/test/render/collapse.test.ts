/**
 * 长输出的折叠（tasks 4.4，design D7）。
 *
 * 折叠这件事只有两个判据能被测出对错：**隐藏的行数报得准不准**，
 * 以及**留下来的东西是不是有界的**。前者错了，折叠与悄悄丢弃在人眼里没有区别；
 * 后者错了，长会话的内存会与工具输出量成正比——而那正是静态区/活跃区划分
 * 要根除的东西。
 */
import { describe, expect, it } from 'vitest';

import {
  PROGRESS_LIMIT,
  RECENT_LIMIT,
  advanceProgress,
  collapseOutput,
  progressText,
} from '@/render/collapse.js';
import type { ProgressFacts } from '@/render/collapse.js';

const EMPTY = { line: undefined, tail: '' };

/** 把一串增量喂进去，拿到累积后的进度事实。 */
function feed(deltas: readonly string[]): ProgressFacts {
  return deltas.reduce<ProgressFacts>(
    (state, delta) => advanceProgress(state, delta),
    advanceProgress(EMPTY, ''),
  );
}

describe('行数是数出来的，不是估的', () => {
  it('十行输出即隐藏九行——摘要那一行不算在隐藏里', () => {
    const facts = feed([`${Array.from({ length: 10 }, (_, i) => `第 ${i + 1} 行`).join('\n')}\n`]);
    const collapsed = collapseOutput(facts);

    expect(facts.lines).toBe(10);
    expect(collapsed?.hiddenLines).toBe(9);
    expect(collapsed?.summary).toBe('第 10 行');
  });

  it('增量在任意位置被切开也不影响计数——它本来就不按行到达', () => {
    const whole = feed(['一\n二\n三\n']);
    const chopped = feed(['一\n二', '\n三', '\n']);

    expect([whole.lines, chopped.lines]).toEqual([3, 3]);
  });

  it('空行不计数：它们是排版，不是内容', () => {
    expect(feed(['一\n\n\n二\n']).lines).toBe(2);
  });

  it('一行以内没有可折叠的东西——不该出现"隐藏 0 行"这种噪音', () => {
    expect(collapseOutput(feed(['只有一行\n']))).toBeUndefined();
    expect(collapseOutput(feed(['连换行都没有']))).toBeUndefined();
  });
});

describe('留下来的东西必须有界', () => {
  it('吐一千行也只留最近若干行——内存不与输出量成正比', () => {
    const facts = feed([`${Array.from({ length: 1_000 }, (_, i) => `行 ${i}`).join('\n')}\n`]);

    expect(facts.recent).toHaveLength(RECENT_LIMIT);
    expect(facts.recent[RECENT_LIMIT - 1]).toBe('行 999');
    // 行数照样是一千：**留几行**与**吐了几行**是两回事，界面要如实说出后者。
    expect(facts.lines).toBe(1_000);
  });

  it('展开时如实标出"这只是一部分"', () => {
    const many = collapseOutput(
      feed([`${Array.from({ length: 50 }, (_, i) => `行 ${i}`).join('\n')}\n`]),
    );
    const few = collapseOutput(feed(['一\n二\n三\n']));

    expect(many?.truncated).toBe(true);
    expect(few?.truncated).toBe(false);
  });

  it('单行过长时从尾部截断，且长度受上限约束', () => {
    const long = 'x'.repeat(PROGRESS_LIMIT * 3);
    const facts = feed([`${long}\n第二行\n`]);

    expect(facts.recent[0]?.length).toBeLessThanOrEqual(PROGRESS_LIMIT);
    expect(facts.recent[0]?.endsWith('x')).toBe(true);
  });
});

describe('活跃行上显示哪一行', () => {
  it('写了一半的优先——它才是"此刻正在发生的事"', () => {
    expect(progressText(feed(['完整的一行\n写了一半']))).toBe('写了一半');
  });

  it('残段写完之后回到最近一条完成的行', () => {
    expect(progressText(feed(['完整的一行\n写了一半', '收尾\n']))).toBe('写了一半收尾');
  });
});

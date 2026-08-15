/**
 * 按帧合并（design D2.5 纪律③）。
 *
 * 合并容易写成"少提交几次"，而真正要证明的是三件事：
 * **一批不丢事件**、**一个窗口只提交一次**、**紧急事件不必等窗口**。
 * 只测第二条，就会写出一个把增量攒着不发的界面。
 */
import { describe, expect, it } from 'vitest';

import { FRAME_INTERVAL_MS, createCoalescer } from '@/render/frame-batch.js';
import type { TimerHandle } from '@/render/frame-batch.js';

/** 手动推进的假时钟。用真定时器会让这组用例既慢又飘。 */
function fakeClock(): {
  setTimer: (task: () => void, ms: number) => TimerHandle;
  clearTimer: (handle: TimerHandle) => void;
  tick: () => void;
  readonly scheduledMs: number[];
} {
  const tasks = new Map<number, () => void>();
  const scheduledMs: number[] = [];
  let id = 0;
  return {
    setTimer: (task, ms) => {
      id += 1;
      scheduledMs.push(ms);
      tasks.set(id, task);
      return id;
    },
    clearTimer: (handle) => {
      tasks.delete(handle as number);
    },
    tick: () => {
      const pending = [...tasks.values()];
      tasks.clear();
      pending.forEach((task) => task());
    },
    scheduledMs,
  };
}

describe('按帧合并', () => {
  it('一个窗口内的多次推送并成一次提交，且一条事件都不丢', () => {
    const clock = fakeClock();
    const commits: number[][] = [];
    const coalescer = createCoalescer<number>({
      commit: (batch) => commits.push([...batch]),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    [1, 2, 3].forEach((n) => coalescer.push(n));
    expect(commits).toEqual([]);

    clock.tick();
    expect(commits).toEqual([[1, 2, 3]]);
  });

  it('窗口取一帧（约 16ms）：肉眼看不出延迟，重绘次数降一个量级', () => {
    const clock = fakeClock();
    const coalescer = createCoalescer<number>({
      commit: () => undefined,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    coalescer.push(1);

    expect(clock.scheduledMs).toEqual([FRAME_INTERVAL_MS]);
  });

  it('两个窗口各提交一次，批次边界清晰', () => {
    const clock = fakeClock();
    const commits: number[][] = [];
    const coalescer = createCoalescer<number>({
      commit: (batch) => commits.push([...batch]),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    coalescer.push(1);
    clock.tick();
    coalescer.push(2);
    coalescer.push(3);
    clock.tick();

    expect(commits).toEqual([[1], [2, 3]]);
  });

  it('flush 立刻提交积压——终止性事件不该等下一个窗口', () => {
    const clock = fakeClock();
    const commits: number[][] = [];
    const coalescer = createCoalescer<number>({
      commit: (batch) => commits.push([...batch]),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    coalescer.push(1);
    coalescer.flush();
    expect(commits).toEqual([[1]]);

    // flush 之后定时器要停掉，否则窗口到点会再提交一次空批。
    clock.tick();
    expect(commits).toEqual([[1]]);
  });

  it('空批不提交：commit 被调用就意味着确实有内容', () => {
    const commits: number[][] = [];
    const coalescer = createCoalescer<number>({ commit: (batch) => commits.push([...batch]) });

    coalescer.flush();

    expect(commits).toEqual([]);
  });

  it('dispose 之后既不再收也不再提交——卸载后 setState 是 React 里最难查的一类泄漏', () => {
    const clock = fakeClock();
    const commits: number[][] = [];
    const coalescer = createCoalescer<number>({
      commit: (batch) => commits.push([...batch]),
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    coalescer.push(1);
    coalescer.dispose();
    coalescer.push(2);
    coalescer.flush();
    clock.tick();

    expect(commits).toEqual([]);
    expect(coalescer.pending).toBe(0);
  });

  it('高频推送下提交次数由窗口决定，而不是由事件数决定', () => {
    const clock = fakeClock();
    let commitCount = 0;
    const coalescer = createCoalescer<number>({
      commit: () => {
        commitCount += 1;
      },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    for (let i = 0; i < 500; i += 1) {
      coalescer.push(i);
    }
    clock.tick();

    // 500 次增量 → 1 次重绘。逐次 setState 的话这里是 500 次整树重排。
    expect(commitCount).toBe(1);
  });
});

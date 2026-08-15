/**
 * 监听器表与一次性信号。
 *
 * 两条行为值得单独测，因为它们各自堵住一类**只在生产才出现**的故障：
 *
 *  - **逐个隔离**：某个监听器抛异常时，其余监听器照常收到。不这么做的话，
 *    渲染层的一个 bug 会顺着"解析到一行 → 通知全部监听器"这条栈把整条链路打断。
 *  - **迟到也能收到关闭**：传输关掉之后才挂上的监听器如果收不到关闭通知，
 *    就会永远等一个不会来的帧。这类竞态只在慢机器上出现，是最难查的一种。
 */
import { describe, expect, it } from 'vitest';

import { createEmitter, createLatch } from '@/transport/emitter.js';

describe('监听器表', () => {
  it('按注册顺序通知全部监听器', () => {
    const seen: string[] = [];
    const emitter = createEmitter<number>();
    emitter.add((n) => seen.push(`a${n}`));
    emitter.add((n) => seen.push(`b${n}`));

    emitter.emit(1);

    expect(seen).toEqual(['a1', 'b1']);
  });

  it('退订后不再收到', () => {
    const seen: number[] = [];
    const emitter = createEmitter<number>();
    const off = emitter.add((n) => seen.push(n));

    emitter.emit(1);
    off();
    emitter.emit(2);

    expect(seen).toEqual([1]);
  });

  it('在回调里退订自己不会漏掉后面的监听器', () => {
    const seen: string[] = [];
    const emitter = createEmitter<number>();
    const off = emitter.add(() => {
      seen.push('first');
      off();
    });
    emitter.add(() => seen.push('second'));

    emitter.emit(1);

    // 直接遍历 Set 会在第一个监听器退订后跳过第二个——快照后再遍历才对。
    expect(seen).toEqual(['first', 'second']);
  });

  it('给了错误出口时，一个监听器抛异常不影响其余监听器', () => {
    const seen: string[] = [];
    const errors: string[] = [];
    const emitter = createEmitter<number>({
      onListenerError: (error) => errors.push((error as Error).message),
    });
    emitter.add(() => {
      throw new Error('渲染层炸了');
    });
    emitter.add(() => seen.push('活下来了'));

    emitter.emit(1);

    expect(seen).toEqual(['活下来了']);
    expect(errors).toEqual(['渲染层炸了']);
  });

  it('没给错误出口时原地重抛——开发期看得见，而不是被静默吞掉', () => {
    const emitter = createEmitter<number>();
    emitter.add(() => {
      throw new Error('没人接');
    });

    expect(() => emitter.emit(1)).toThrow('没人接');
  });

  it('clear 清空全部监听器，size 如实反映数量', () => {
    const emitter = createEmitter<number>();
    emitter.add(() => undefined);
    emitter.add(() => undefined);
    expect(emitter.size).toBe(2);

    emitter.clear();

    expect(emitter.size).toBe(0);
  });
});

describe('一次性信号', () => {
  it('只发一次：重复 settle 不再通知', () => {
    const seen: string[] = [];
    const latch = createLatch<string>();
    latch.add((value) => seen.push(value));

    latch.settle('第一次');
    latch.settle('第二次');

    expect(seen).toEqual(['第一次']);
    expect([latch.settled, latch.value]).toEqual([true, '第一次']);
  });

  it('已定之后才挂上的监听器立刻收到当时的值', () => {
    const seen: string[] = [];
    const latch = createLatch<string>();
    latch.settle('关了');

    latch.add((value) => seen.push(value));

    expect(seen).toEqual(['关了']);
  });

  it('已定之后的退订函数是空操作，调用它不出错', () => {
    const latch = createLatch<string>();
    latch.settle('关了');
    const off = latch.add(() => undefined);

    expect(() => off()).not.toThrow();
  });

  it('未定时值为空', () => {
    const latch = createLatch<string>();

    expect([latch.settled, latch.value]).toEqual([false, undefined]);
  });

  it('监听器抛异常时走同一个错误出口', () => {
    const errors: string[] = [];
    const latch = createLatch<string>({
      onListenerError: (error) => errors.push((error as Error).message),
    });
    latch.add(() => {
      throw new Error('关闭处理炸了');
    });

    latch.settle('关了');

    expect(errors).toEqual(['关闭处理炸了']);
  });
});

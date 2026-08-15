/**
 * 交互模式的界面挂载点（tasks 4.1）。
 *
 * 这个文件只有十几行，但它是**唯一一处真的碰终端**的代码，因此值得单独守两件事：
 *
 *  1. **挂上去之后事件源真的接到了终端上。** 接缝接错了不会报错，只会安静地
 *     什么都不显示——而那正是"命令行看起来卡住了"的样子。
 *  2. **`unmount` 真的拆掉。** 订阅没撤掉，事件源就一直握着一个已经卸载的界面，
 *     命令跑完了进程也退不出去。
 *
 * 断言落在**测试自己提供的动态数据**上（一段独有的文本），而不是界面的固定文案：
 * 后者一改就红，且不约束任何行为。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { mountInkTui } from '@/commands/tui.js';
import type { ViewEvent } from '@/render/types.js';
import type { ViewEventSource } from '@/render/use-transcript.js';

/** 一个能数出还剩几个订阅者的事件源。"拆干净了没有"就靠它。 */
function bridge(): ViewEventSource & { push: (event: ViewEvent) => void; count: () => number } {
  const listeners = new Set<(event: ViewEvent) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push(event) {
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    count: () => listeners.size,
  };
}

/** 接管真实标准输出，把 ink 写出去的字节收下来。 */
function captureStdout(): { written: () => string; restore: () => void } {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    chunks.push(String(chunk));
    return true;
  });
  return { written: () => chunks.join(''), restore: () => spy.mockRestore() };
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 40));

afterEach(() => {
  vi.restoreAllMocks();
});

describe('把事件源挂到终端上', () => {
  it('事件源上来的东西真的写到了标准输出', async () => {
    const source = bridge();
    const stdout = captureStdout();
    const tui = mountInkTui({ source, ascii: true });
    try {
      // 用错误级别的提示：它是"紧急事件"，不必等合并窗口。
      source.push({ kind: 'note', level: 'error', text: 'sentinel-42', code: undefined });
      await settle();
    } finally {
      tui.unmount();
      stdout.restore();
    }

    expect(stdout.written()).toContain('sentinel-42');
  });

  it('`unmount` 之后订阅被撤掉——不撤，命令跑完进程也退不出去', async () => {
    const source = bridge();
    const stdout = captureStdout();
    const tui = mountInkTui({ source, ascii: true });
    await settle();
    const mounted = source.count();
    tui.unmount();
    await settle();
    const afterUnmount = source.count();
    stdout.restore();

    expect([mounted, afterUnmount]).toEqual([1, 0]);
  });

  it('卸载之后再来的事件不再产生任何输出', async () => {
    const source = bridge();
    const stdout = captureStdout();
    const tui = mountInkTui({ source, ascii: true });
    await settle();
    tui.unmount();
    const before = stdout.written();
    source.push({ kind: 'note', level: 'error', text: 'after-unmount-99', code: undefined });
    await settle();
    const after = stdout.written();
    stdout.restore();

    expect(after).toBe(before);
    expect(after).not.toContain('after-unmount-99');
  });

  it('不给应答回调即没有通道：面板只呈现，按键一概不收', async () => {
    const source = bridge();
    const stdout = captureStdout();
    // 测试进程的标准输入不是终端。挂上一块要收键的面板会当场要 raw mode；
    // 这条用例证明的正是"不给 onAnswer 时那条路根本不会被走到"。
    const tui = mountInkTui({ source, ascii: true, onAnswer: undefined });
    try {
      source.push({
        kind: 'prompt-opened',
        prompt: {
          id: 'p1',
          body: {
            kind: 'approval',
            boundary: {
              kind: 'path-outside',
              subject: '/marker-path-7',
              detail: undefined,
              access: 'write',
              enforcedBy: undefined,
            },
            toolName: undefined,
            callId: undefined,
          },
        },
      });
      await settle();
    } finally {
      tui.unmount();
      stdout.restore();
    }

    expect(stdout.written()).toContain('/marker-path-7');
  });
});

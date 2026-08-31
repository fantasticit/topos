/**
 * 事件源 → 界面的整条链路。
 *
 * 这里验的是**合并闸真的在链路上**，而不只是 `frame-batch.ts` 里那个类自己好用：
 * 一个正确实现的合并器，只要有人绕过它直接 `setState`，收益就是零。
 */
import { describe, expect, it } from 'vitest';
import { render } from 'ink-testing-library';

import { TranscriptApp } from '@/render/app.js';
import type { ViewEvent } from '@/render/types.js';
import type { ViewEventSource } from '@/render/use-transcript.js';

/** 手动推送的事件源。 */
function manualSource(): ViewEventSource & { push: (event: ViewEvent) => void } {
  const listeners = new Set<(event: ViewEvent) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push(event) {
      listeners.forEach((listener) => listener(event));
    },
  };
}

/**
 * 等到帧上出现目标为止，**而不是睡一段固定时长再读**。
 *
 * 这里换掉的是原先的 `afterWindow(ms)`：`push()` 之后睡 N 毫秒，然后直接断言
 * `lastFrame()`。那个形态在满负载并行跑时会红，而单跑与整包跑都绿。根因不是
 * "机器慢所以 N 毫秒不够"——实测把机器压到六倍慢，那两条用例一次都没红，因为
 * 定时器抢不走正在执行的提交。真正的机制是**事件循环相位**：
 *
 *  - `push()` 触发的 `setState`，其 React 提交排在 **check 相位**（React 的
 *    Scheduler 在 Node 上走 `setImmediate`；实测 50 个微任务不够、一个宏任务够，
 *    且 ink 用 LegacyRoot、同步工作循环不让出，整个提交在一个 turn 内跑完）。
 *  - 若 `push()` 发生在 timers / poll 相位，同一轮迭代的 check 相位就在后面，
 *    提交必定先于任何定时器发生——机器再慢也绿。
 *  - 若 `push()` 恰好发生在 **check 相位**，新排的 immediate 要顺延到下一轮迭代，
 *    而下一轮迭代**先走 timers 相位**。此时只要中间被剥夺 CPU 超过 N 毫秒，
 *    那个 sleep 的定时器就先于提交触发，读到的是**上一帧**——红。
 *
 * 用例落在哪个相位由 vitest runner 的内部 await 决定，逐次不同；被剥夺 CPU
 * 几十毫秒在 `pnpm -r test`（二十个包各起满 worker）下是常态。两个条件同时命中
 * 才红，于是它表现为低频 flaky。
 *
 * 因此**固定 sleep 在这里没有"够长"的取值**：它赌的是绝对时间，而要等的是一个
 * 事件。同目录 `repl-app.test.tsx` 因同一个病早已改成这个形态，此处沿用。
 *
 * **为什么不用假时钟**：这条链路上要等的东西根本不挂在定时器上——urgent 事件是
 * 同步 `flush()`，压根没有定时器；真正的延迟在 React Scheduler 的 `setImmediate`
 * 与 ink 写回 stdout。把时钟拨快只会让合并窗口提前到点，帧该没提交还是没提交。
 *
 * 判据是"这条用例在一台慢十倍的机器上还成不成立"：轮询只是多转几圈，成立。
 *
 * 超时后抛出时**带上最后一帧**，否则只知道断言没成立，看不见界面长什么样。
 */
async function until(
  lastFrame: () => string | undefined,
  predicate: (frame: string) => boolean,
  label: string,
  timeoutMs = 5_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const frame = lastFrame() ?? '';
    if (predicate(frame)) {
      return frame;
    }
    if (Date.now() > deadline) {
      throw new Error(`等「${label}」超过 ${timeoutMs}ms 仍未成立。最后一帧：\n${frame}`);
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

/**
 * 「久到不可能等到」的合并窗口。
 *
 * 两处要用它，理由是同一个：**窗口必须比等待上限大得多**，否则"其实等了窗口"
 * 的实现也能蒙混过关。`until` 最多等 5 秒，窗口若也取 5 秒就说明不了任何事；
 * 取十分钟，用例就只剩一种过法。
 *
 *  - 验 urgent 事件「不等窗口」：过了，就只可能是 `flush()` 立刻提交的。
 *  - 验增量「窗口内不落地」：没落地，就只可能是闸门真的拦住了。
 */
const NEVER_MS = 600_000;

const SUMMARY = {
  inputTokens: 1,
  outputTokens: 2,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 1,
  wallMs: 3,
};

describe('事件源接入界面', () => {
  it('增量在合并窗口内不落地，窗口过后一次性呈现', async () => {
    /*
     * 前半句（窗口内不落地）用**双实例锚点**验，不用"睡一会儿再看"，也不用原先
     * 那句紧跟 `push()` 的同步断言——那句是**空转的**：变异检验里把合并闸整个
     * 绕掉、逐条 `setState`，它照样绿。原因是 ink 的提交本来就是异步的
     * （见 `until` 的注释），`push()` 刚返回时无论有没有闸，帧上都还没有东西。
     *
     * 有区分力的那一层是这样搭的：甲的窗口长到不可能到点，乙是另一棵独立的界面、
     * 窗口很短。等乙落地，就证明 React 的调度队列已经排空过一轮——甲的更新排在
     * 乙前面，若甲绕过了闸，它必定已经写到帧上了。此时甲仍是空的，闸才真的在。
     */
    const held = manualSource();
    const heldView = render(<TranscriptApp source={held} intervalMs={NEVER_MS} ascii={true} />);
    held.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '一' });
    held.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '二' });

    const ticking = manualSource();
    const tickView = render(<TranscriptApp source={ticking} intervalMs={5} ascii={true} />);
    ticking.push({ kind: 'note', level: 'info', text: 'anchor-note', code: undefined });
    await until(tickView.lastFrame, (frame) => frame.includes('anchor-note'), '锚点界面落地');

    expect(heldView.lastFrame() ?? '').not.toContain('一二');
    heldView.unmount();
    tickView.unmount();

    // 后半句：窗口正常时，两条增量在窗口过后一次性呈现。
    const source = manualSource();
    const view = render(<TranscriptApp source={source} intervalMs={30} ascii={true} />);
    source.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '一' });
    source.push({ kind: 'text', channel: 'answer', segmentId: 'm', text: '二' });

    await until(view.lastFrame, (frame) => frame.includes('一二'), '合并后的增量落地');
    view.unmount();
  });

  it('一个窗口里的多条事件全部生效，合并的是提交次数不是事件', async () => {
    const source = manualSource();
    const view = render(<TranscriptApp source={source} intervalMs={20} ascii={true} />);

    source.push({
      kind: 'tool-started',
      callId: 'c1',
      name: 'alpha',
      category: 'exec',
      detail: undefined,
    });
    source.push({
      kind: 'tool-started',
      callId: 'c2',
      name: 'bravo',
      category: 'exec',
      detail: undefined,
    });
    source.push({ kind: 'note', level: 'info', text: 'charlie', code: undefined });

    /*
     * 只等**第一条**露面，再断言另外两条已经在同一帧上。这正是"合并的是提交次数
     * 不是事件"：三条挤在一个窗口里，它们要么一起出现，要么就是有人在丢事件。
     */
    const frame = await until(view.lastFrame, (f) => f.includes('alpha'), '首条事件落地');

    expect([frame.includes('alpha'), frame.includes('bravo'), frame.includes('charlie')]).toEqual([
      true,
      true,
      true,
    ]);
    view.unmount();
  });

  it('运行收尾不等窗口，立刻呈现——进程随后就要退出了', async () => {
    const source = manualSource();
    // 成功结局不画页脚，用伪成功验「urgent 立刻提交」——标签会出现。
    const view = render(<TranscriptApp source={source} intervalMs={NEVER_MS} ascii={true} />);

    source.push({
      kind: 'run-finished',
      outcome: 'max-turns',
      summary: SUMMARY,
      detail: undefined,
      code: undefined,
    });

    const frame = await until(view.lastFrame, (f) => /最大轮数|!/u.test(f), '收尾标签立刻呈现');

    expect(frame).toMatch(/最大轮数|!/u);
    view.unmount();
  });

  it('错误通知同样不等窗口', async () => {
    const source = manualSource();
    const view = render(<TranscriptApp source={source} intervalMs={NEVER_MS} ascii={true} />);

    source.push({ kind: 'note', level: 'error', text: 'endpoint-down', code: 'E1' });

    const frame = await until(view.lastFrame, (f) => f.includes('endpoint-down'), '错误立刻呈现');

    expect(frame).toContain('endpoint-down');
    view.unmount();
  });

  it('卸载后退订：事件源上不再挂着已消失的界面', () => {
    const listeners = new Set<(event: ViewEvent) => void>();
    const source: ViewEventSource = {
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const { unmount } = render(<TranscriptApp source={source} ascii={true} />);
    expect(listeners.size).toBe(1);

    unmount();
    expect(listeners.size).toBe(0);
  });

  it('思考通道不进对话区——展开开关不再把思考铺开', async () => {
    const thought = '一段很长的推理';
    /*
     * 这条断言是**负面**的（思考不许出现），轮询等不了"某样东西不出现"——起点就
     * 成立，一轮都不用等，断言变成空转。所以在**同一个合并窗口里**再塞一条回答，
     * 等它露面当锚点：锚点在，就说明那一批（含思考事件）确实已经提交过了，此时
     * 思考仍不在帧上，才是真的没铺开。这比原先"睡 40ms 再看"强，不弱。
     */
    const anchor = '锚点回答';

    const collapsed = manualSource();
    const view = render(<TranscriptApp source={collapsed} intervalMs={10} ascii={true} />);
    collapsed.push({ kind: 'text', channel: 'reasoning', segmentId: 'r', text: thought });
    collapsed.push({ kind: 'text', channel: 'answer', segmentId: 'a', text: anchor });
    const frame = await until(view.lastFrame, (f) => f.includes(anchor), '折叠态锚点落地');
    expect(frame).not.toContain(thought);
    expect(frame).not.toContain('思考');
    view.unmount();

    const expanded = manualSource();
    const view2 = render(
      <TranscriptApp source={expanded} intervalMs={10} ascii={true} reasoningExpanded={true} />,
    );
    expanded.push({ kind: 'text', channel: 'reasoning', segmentId: 'r', text: thought });
    expanded.push({ kind: 'text', channel: 'answer', segmentId: 'a', text: anchor });
    const frame2 = await until(view2.lastFrame, (f) => f.includes(anchor), '展开态锚点落地');
    expect(frame2).not.toContain(thought);
    view2.unmount();
  });
});

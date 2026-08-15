/**
 * ink 渲染（tasks 3.1 / 3.2 / 3.3）。
 *
 * 归约的正确性已经在 `model.test.ts` 里以状态断言证明过了；这里测的是
 * **只有真渲染才验得出来的三件事**：
 *
 *  1. 交错的并发工具确实各占一行，而不是交替刷屏；
 *  2. 冻结的内容进入静态区，且**只被输出一次**；
 *  3. 思考通道默认折叠、展开后才铺开。
 *
 * 断言尽量落在测试自己提供的动态数据（工具名、调用标识、字数）上，
 * 而不是界面上的固定文案——后者一改就红，且不约束任何行为。
 */
import { describe, expect, it } from 'vitest';
import { Static, Text } from 'ink';
import { render } from 'ink-testing-library';
import { Children, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';

import { Transcript } from '@/render/app.js';
import { EMPTY_TRANSCRIPT, createLedger, reduceAll } from '@/render/model.js';
import { ActiveToolPanel } from '@/render/tools.js';
import type { TranscriptState, ViewEvent } from '@/render/types.js';

function build(
  events: readonly ViewEvent[],
  overrides: Partial<TranscriptState> = {},
): TranscriptState {
  return { ...reduceAll(EMPTY_TRANSCRIPT, events, createLedger()), ...overrides };
}

function occurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/**
 * 在元素树里找某个类型的第一个节点。
 *
 * 用元素树而不是渲染出来的字节，是因为「谁在 Static 里、谁在外面」是一个**结构**事实；
 * 它在字节流上恰好被测试宿主抹平了（见下方 describe 的说明），但在结构上一目了然。
 */
function findByType(node: ReactNode, type: unknown): ReactElement | undefined {
  if (!isValidElement(node)) {
    return undefined;
  }
  if (node.type === type) {
    return node;
  }
  const children = (node.props as { children?: ReactNode }).children;
  let found: ReactElement | undefined;
  Children.forEach(children, (child) => {
    found = found ?? findByType(child, type);
  });
  return found;
}

const TOOL_A = 'alpha-tool';
const TOOL_B = 'bravo-tool';

function started(callId: string, name: string): ViewEvent {
  return { kind: 'tool-started', callId, name, category: 'exec', detail: undefined };
}

function finished(callId: string): ViewEvent {
  return {
    kind: 'tool-finished',
    callId,
    name: callId,
    category: 'exec',
    outcome: 'ok',
    durationMs: 12,
    detail: undefined,
  };
}

describe('交错的并发工具（tasks 3.1）', () => {
  it('两个工具同时在飞时，各占一行且各出现一次', () => {
    const state = build([started('call-a', TOOL_A), started('call-b', TOOL_B)]);
    const { lastFrame } = render(<Transcript state={state} ascii={true} />);
    const frame = lastFrame() ?? '';

    expect(occurrences(frame, TOOL_A)).toBe(1);
    expect(occurrences(frame, TOOL_B)).toBe(1);
  });

  it('交错的事件流不会把某个工具的行重复输出', () => {
    // A 开始 → B 开始 → B 结束 → A 结束：并行执行下最常见的交错形状。
    const state = build([
      started('call-a', TOOL_A),
      started('call-b', TOOL_B),
      finished('call-b'),
      finished('call-a'),
    ]);
    const { lastFrame } = render(<Transcript state={state} ascii={true} />);
    const frame = lastFrame() ?? '';

    // 顺序追加的实现会让每个工具出现两次（一次运行中、一次结束）。
    expect(occurrences(frame, TOOL_A)).toBe(1);
    expect(occurrences(frame, TOOL_B)).toBe(1);
  });

  it('两个工具的行分属不同的输出行，没有被挤在一起', () => {
    const state = build([started('call-a', TOOL_A), started('call-b', TOOL_B)]);
    const { lastFrame } = render(<Transcript state={state} ascii={true} />);
    const lines = (lastFrame() ?? '').split('\n');

    expect(lines.filter((line) => line.includes(TOOL_A))).toHaveLength(1);
    expect(lines.filter((line) => line.includes(TOOL_B) && line.includes(TOOL_A))).toEqual([]);
  });
});

/**
 * 静态区的验证方式，需要先说清楚一件事：**不能靠数输出流里出现了几次**。
 *
 * `ink-testing-library` 的 stdout 桩不是 TTY，而 ink 在非 TTY 下走的是另一条分支——
 * 它每次都把「累积的静态输出 + 当前动态输出」整个写一遍，不用 `logUpdate` 的
 * 擦除重写。于是在这个测试宿主里，静态区与活跃区在字节流上根本区分不开。
 * 数出现次数只会得到一个由测试宿主决定的数字，与被测的架构无关。
 *
 * 所以这里改成验两件**真正决定长会话开销**的事：
 *
 *  1. `<Static>` 对每一项只调用一次渲染函数（ink 的契约，也是全部收益的来源）；
 *  2. 冻结项确实被交给了 `<Static>`，而活跃项确实**没有**。
 */
describe('静态区只渲染一次（design D2.5 纪律①）', () => {
  it('ink 的 Static 对每一项只调用一次渲染函数——这是全部收益的来源', () => {
    const rendered: string[] = [];
    function Probe({ items }: { readonly items: readonly string[] }): ReactElement {
      return (
        <Static items={[...items]}>
          {(item) => {
            rendered.push(item);
            return <Text key={item}>{item}</Text>;
          }}
        </Static>
      );
    }

    const { rerender } = render(<Probe items={['a']} />);
    rerender(<Probe items={['a', 'b']} />);
    rerender(<Probe items={['a', 'b', 'c']} />);

    // 三次重绘、六个「项 × 次」的组合，但每一项只被渲染过一次。
    expect(rendered).toEqual(['a', 'b', 'c']);
  });

  it('冻结项进 Static，活跃项不进——两者的归属由组件结构决定，不靠自觉', () => {
    const state = build([started('call-a', TOOL_A), finished('call-a'), started('call-b', TOOL_B)]);
    const tree = Transcript({ state, ascii: true });
    const staticNode = findByType(tree, Static);

    expect(staticNode?.props).toMatchObject({ items: [...state.frozen] });
    // 活跃工具面板必须在 Static 之外，否则它一旦被渲染就再也更新不了。
    expect(findByType(staticNode, ActiveToolPanel)).toBeUndefined();
    expect(findByType(tree, ActiveToolPanel)?.props).toMatchObject({
      tools: [...state.activeTools],
    });
  });

  it('会话变长时 Static 收到的项只增不改：第 N 项在第 N+1 次渲染时仍是同一个对象', () => {
    const ledger = createLedger();
    const first = reduceAll(
      EMPTY_TRANSCRIPT,
      [started('call-a', TOOL_A), finished('call-a')],
      ledger,
    );
    const second = reduceAll(first, [started('call-b', TOOL_B), finished('call-b')], ledger);

    const before = findByType(Transcript({ state: first, ascii: true }), Static)?.props as {
      items: readonly unknown[];
    };
    const after = findByType(Transcript({ state: second, ascii: true }), Static)?.props as {
      items: readonly unknown[];
    };

    // 同一个引用 = ink 的 `items` 比对不会认为它变了 = 它不会被重渲染。
    expect(after.items[0]).toBe(before.items[0]);
    expect(after.items).toHaveLength(2);
  });
});

describe('思考通道不进对话区', () => {
  const thought = '这是一段很长的推理过程，它不该把答案埋掉。';
  const answer = '最终答案。';

  it('思考正文与折叠摘要都不出现——终端无法点击展开，画出来只占位', () => {
    const state = build([
      { kind: 'text', channel: 'reasoning', segmentId: 'r', text: thought },
      { kind: 'text', channel: 'answer', segmentId: 'a', text: answer },
    ]);
    const frame = render(<Transcript state={state} ascii={true} />).lastFrame() ?? '';

    expect(frame).not.toContain(thought);
    expect(frame).not.toContain('思考');
    expect(frame).not.toContain(String([...thought].length));
    expect(frame).toContain(answer);
  });

  it('即便要求展开也不画思考——展开键管的是工具输出，不是思考通道', () => {
    const state = build([{ kind: 'text', channel: 'reasoning', segmentId: 'r', text: thought }], {
      reasoningExpanded: true,
    });
    const frame = render(<Transcript state={state} ascii={true} />).lastFrame() ?? '';

    expect(frame).not.toContain(thought);
  });

  it('两个通道分路：答案行里不会夹进思考正文', () => {
    const state = build([
      { kind: 'text', channel: 'answer', segmentId: 'a', text: answer },
      { kind: 'text', channel: 'reasoning', segmentId: 'r', text: thought },
    ]);
    const frame = render(<Transcript state={state} ascii={true} />).lastFrame() ?? '';
    const answerLine = frame.split('\n').find((line) => line.includes(answer)) ?? '';

    expect(answerLine).not.toContain(thought);
  });
});

describe('运行收尾', () => {
  it('成功结局不画运行结束行；伪成功仍画出且与成功不同', () => {
    const summary = {
      inputTokens: 1,
      outputTokens: 2,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 9,
      wallMs: 12,
    };
    const okFrame =
      render(
        <Transcript
          state={build([
            { kind: 'run-finished', outcome: 'ok', summary, detail: undefined, code: undefined },
          ])}
          ascii={true}
        />,
      ).lastFrame() ?? '';
    const cappedFrame =
      render(
        <Transcript
          state={build([
            {
              kind: 'run-finished',
              outcome: 'max-turns',
              summary,
              detail: undefined,
              code: undefined,
            },
          ])}
          ascii={true}
        />,
      ).lastFrame() ?? '';

    expect(okFrame).not.toContain('运行结束');
    expect(okFrame).not.toContain(String(summary.turns));
    expect(cappedFrame).not.toBe(okFrame);
    expect(cappedFrame).toMatch(/!|⚠|达到最大轮数/u);
  });

  it('运行收尾后活跃区被清空，界面上不再留"运行中"的行', () => {
    const state = build([
      started('call-a', TOOL_A),
      {
        kind: 'run-finished',
        outcome: 'ok',
        summary: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          turns: 1,
          wallMs: 1,
        },
        detail: undefined,
        code: undefined,
      },
    ]);

    expect(state.activeTools).toEqual([]);
    expect(
      occurrences(render(<Transcript state={state} ascii={true} />).lastFrame() ?? '', TOOL_A),
    ).toBe(1);
  });
});

/**
 * **看得见子代理到底干了什么。**
 *
 * 今天界面上一个在飞的子代理只有一张「某专家运行中」的卡片——它的中间过程按协议次版本
 * 9 的裁决一条都不上父会话的帧流，于是用户没有任何依据判断它跑对没有。而「掐掉重派」
 * 这个动作已经存在：在没有判断依据时，它就是掷骰子。
 *
 * 这一组用例钉的四件事：
 *
 *  1. **入口在两种状态下都在**——在飞的那张卡默认展开，收尾的那张默认收起
 *     （`defaultOpenOf`）。入口若住在折叠区里，「已收尾」那一半就等于没有，而那一半
 *     恰恰是最有价值的：报告可疑时回头查它是怎么得出来的。
 *  2. **点开拉的是那个子代理自己的会话**，不是用户此刻正看着的这一条。
 *  3. **拉不到时是明确降级**：一片空白与"这个子代理什么都没干"在屏幕上分不开。
 *  4. **只读**：这一块不提供任何回写入口（运行干预那一整套刚被整个撤销）。
 *
 * 断言一律落在结构标志与回调入参上，不落在文案上——措辞会改，行为不会。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SessionReplay } from '@topos/core/observability';
import { childSessionIdOf } from '@topos/plugin-subagent/session-id';

import { TranscriptPane } from '@/AppTranscript.js';
import type { SubagentLogPort } from '@/subagent-log.js';
import { emptyTranscript, type GuiRow, type TranscriptState } from '@/transcript-model.js';

afterEach(cleanup);

const PARENT = '7f1c0b52-2f2e-4a5b-9d3c-6a0e1b2c3d4e';
const FLYING = '1391874d-6d2c-492a-b09e-f47ecf18f77a';
const SETTLED = '2a4b6c8d-0e1f-4234-8567-89abcdef0123';

const SESSION = {
  sessionId: PARENT,
  workspaceId: 'w1',
  phase: 'idle',
  pendingRequests: [],
} as never;

function row(id: string, status: string): GuiRow {
  return {
    id: `subagent-${id}`,
    kind: 'subagent',
    seq: status === 'running' ? 1 : 2,
    frozen: status !== 'running',
    name: 'researcher',
    preview: status === 'running' ? '查端点定价' : '结论：三家里最便宜的是甲。',
    status,
  };
}

function transcript(): TranscriptState {
  return {
    ...emptyTranscript(),
    rows: [row(FLYING, 'running'), row(SETTLED, 'completed')],
    lastSeq: 2,
  };
}

/** 一份看得出"确实读到了东西"的回放。形状按 `SessionReplay`，内容不重要。 */
function replay(): SessionReplay {
  return {
    events: 12,
    runs: [
      {
        runId: 'sub-run-1',
        status: 'ok',
        turns: 2,
        warnings: [],
        entries: [
          { kind: 'user', seq: 1, text: '查端点定价', attachments: 0 },
          { kind: 'assistant', seq: 2, text: '我先看看官网', toolCalls: [] },
        ],
      },
    ],
  } as never;
}

function portWith(load: SubagentLogPort['load']): SubagentLogPort {
  return { parentSessionId: PARENT, load };
}

function paint(port: SubagentLogPort) {
  return render(<TranscriptPane transcript={transcript()} session={SESSION} subagentLog={port} />);
}

function entries(): readonly Element[] {
  return [...document.querySelectorAll('[data-subagent-log]')];
}

describe('子代理执行记录的入口', () => {
  it('在飞与已收尾两张卡上都有，且不必先展开卡片', () => {
    paint(portWith(async () => replay()));

    /*
     * **判据是"两张卡各有一个"**，不是"页面上有入口"。收尾的那张默认收起
     * （`defaultOpenOf`）——入口若住在折叠区里，这一条会在只剩在飞那一张时照样绿。
     */
    const owners = entries().map((node) =>
      node.closest('[data-row="subagent"]')?.getAttribute('data-status'),
    );

    expect(owners).toEqual(['running', 'completed']);
  });

  it('普通工具行上没有这个入口——它只回答"派出去的那位干了什么"', () => {
    const tool: GuiRow = {
      id: 'tool-c1',
      kind: 'tool',
      seq: 1,
      frozen: true,
      name: 'Read',
      status: 'ok',
    };
    render(
      <TranscriptPane
        transcript={{ ...emptyTranscript(), rows: [tool], lastSeq: 1 }}
        session={SESSION}
        subagentLog={portWith(async () => replay())}
      />,
    );

    expect(entries()).toHaveLength(0);
  });

  it('没有回读能力时整个入口不出现，而不是点了没反应', () => {
    render(<TranscriptPane transcript={transcript()} session={SESSION} />);

    expect(entries()).toHaveLength(0);
  });
});

describe('点开之后读的是哪条日志', () => {
  it('读的是那个子代理自己的会话，不是用户正开着的这一条', async () => {
    const load = vi.fn(async () => replay());
    paint(portWith(load));

    await userEvent.click(entries()[1] as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-subagent-log-overlay]')).not.toBeNull();
    });
    expect(load.mock.calls).toEqual([[childSessionIdOf(PARENT, SETTLED)]]);
    // 同一条断言的另一半：**父会话没有被当成落点**。拼错前缀时拿到的正是它。
    expect(load.mock.calls.flat()).not.toContain(PARENT);
  });

  it('两张卡各读各的，不会互相串', async () => {
    const load = vi.fn(async () => replay());
    paint(portWith(load));

    await userEvent.click(entries()[0] as Element);
    await waitFor(() => {
      expect(load.mock.calls).toHaveLength(1);
    });

    expect(load.mock.calls[0]).toEqual([childSessionIdOf(PARENT, FLYING)]);
  });
});

describe('读不到时说得出发生了什么', () => {
  it('日志读不出来：摆出失败与下一步，不是一片空白', async () => {
    const load = vi.fn(async () => {
      throw new Error('工作区当前不可访问');
    });
    paint(portWith(load));

    await userEvent.click(entries()[1] as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-subagent-log-error]')).not.toBeNull();
    });
    // 失败与"读到了但里面是空的"必须分得开：两者的下一步完全不同。
    expect(document.querySelector('[data-subagent-log-empty]')).toBeNull();
  });

  it('日志是空的：说"还没有记录"，而不是显示成一次读取失败', async () => {
    const load = vi.fn(async () => ({ events: 0, runs: [] }) as never as SessionReplay);
    paint(portWith(load));

    await userEvent.click(entries()[1] as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-subagent-log-empty]')).not.toBeNull();
    });
    expect(document.querySelector('[data-subagent-log-error]')).toBeNull();
  });
});

describe('只读', () => {
  it('展开的记录里没有任何回写入口', async () => {
    paint(portWith(async () => replay()));

    await userEvent.click(entries()[1] as Element);
    await waitFor(() => {
      expect(document.querySelector('[data-subagent-log-overlay]')).not.toBeNull();
    });

    const overlay = document.querySelector('[data-subagent-log-overlay]') as Element;

    /*
     * 运行干预那一整套（发消息 / 追问 / 中断）刚被整个撤销，理由是三条机理级缺陷。
     * 这一条钉的是"它没有换个名字回来"：这一块里不许出现任何输入控件。
     */
    expect(overlay.querySelectorAll('input, textarea')).toHaveLength(0);
  });
});

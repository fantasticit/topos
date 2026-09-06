/**
 * **看得见子代理到底干了什么。**
 *
 * 今天界面上一个在飞的子代理只有一张「某专家运行中」的卡片——它的中间过程按协议次版本
 * 9 的裁决一条都不上父会话的帧流，于是用户没有任何依据判断它跑对没有。而「掐掉重派」
 * 这个动作已经存在：在没有判断依据时，它就是掷骰子。
 *
 * 这一组用例钉的六件事：
 *
 *  1. **入口在两种状态下都在**——在飞的那张卡默认展开，收尾的那张默认收起
 *     （`defaultOpenOf`）。入口若住在折叠区里，「已收尾」那一半就等于没有，而那一半
 *     恰恰是最有价值的：报告可疑时回头查它是怎么得出来的。
 *  2. **点开拉的是那个子代理自己的会话**，不是用户此刻正看着的这一条。
 *  3. **拉不到时是明确降级**：一片空白与"这个子代理什么都没干"在屏幕上分不开。
 *  4. **空日志再分两档**：已收尾的那一条记录永远不会再出现，对它说「稍后重新打开」
 *     是让用户去做一件不会兑现的事。
 *  5. **只读**：这一块不提供任何回写入口（运行干预那一整套刚被整个撤销）。判据不是
 *     "没有输入框"——被撤销的那套里最像会回来的是一个**中断按钮**，它不需要输入框。
 *  6. **这一屏自己那三条裁决**：默认只展开最近一次运行、对账口数的是两个不同的数、
 *     不在这里编一句按平台分叉的沙箱说明。三条从前一条都没有用例守着。
 *
 * 断言一律落在结构标志与回调入参上，不落在文案上——措辞会改，行为不会。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SessionReplay, SessionReplayRun } from '@topos/core/observability';
import { childSessionIdOf } from '@topos/plugin-subagent/session-id';

import type { SubagentLogPort } from '@/features/conversation/model/transcript/subagent-log.js';
import { emptyTranscript } from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { replayRunAdviceOf } from '@/features/diagnostics/model/session-replay-view.js';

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

/** 一条**被重派过**的会话：两次运行。默认只展开最后那一次，只有两次以上才分得出来。 */
function twoRunReplay(): SessionReplay {
  return {
    events: 31,
    runs: [
      {
        runId: 'sub-run-1',
        status: 'interrupted',
        turns: 1,
        warnings: [],
        entries: [{ kind: 'user', seq: 1, text: '查端点定价', attachments: 0 }],
      },
      {
        runId: 'sub-run-2',
        status: 'ok',
        turns: 2,
        warnings: [],
        entries: [{ kind: 'user', seq: 2, text: '重来一次', attachments: 0 }],
      },
    ],
  } as never;
}

/**
 * 一次**因为没有沙箱后端而终止**的运行。
 *
 * 这一档的下一步里，有一段是**按平台分叉**的（宿主的 `sandboxRemedyOf`），而转录这一侧
 * 手里没有它。归因链条：终态 `error` + 运行错误码 `TOOL_EXECUTION_IMPOSSIBLE` + 工具码
 * `sandbox-unavailable` → 根因 `sandbox-unavailable` → `needsPlatformSandboxRemedy`。
 */
function sandboxRun(): SessionReplayRun {
  return {
    runId: 'sub-run-x',
    status: 'error',
    errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
    turns: 1,
    warnings: [],
    entries: [
      {
        kind: 'assistant',
        seq: 1,
        text: '我先看看这台机器上能不能跑命令',
        toolCalls: [
          { callId: 'c1', name: 'Bash', seq: 1, outcome: 'error', code: 'sandbox-unavailable' },
        ],
      },
    ],
  } as never;
}

function sandboxReplay(): SessionReplay {
  return { events: 5, runs: [sandboxRun()] } as never;
}

function emptyReplay(): SessionReplay {
  return { events: 0, runs: [] } as never;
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

/** 点开第 `index` 张卡的入口，等到那一屏真的挂上来。**0 是在飞的那张，1 是已收尾的那张。** */
async function openLog(index: number): Promise<Element> {
  await userEvent.click(entries()[index] as Element);
  await waitFor(() => {
    expect(document.querySelector('[data-subagent-log-overlay]')).not.toBeNull();
  });
  return document.querySelector('[data-subagent-log-overlay]') as Element;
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
    paint(portWith(async () => emptyReplay()));

    await userEvent.click(entries()[1] as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-subagent-log-empty]')).not.toBeNull();
    });
    expect(document.querySelector('[data-subagent-log-error]')).toBeNull();
  });
});

/**
 * **空日志这一档还得再分成两句，而分岔的依据是那一行的状态。**
 *
 * 已经收尾的子代理，它的日志要么已经写完、要么永远不会有；对这一档说「请稍后重新打开」
 * 是让用户去做一件永远不会兑现的事。而这条路径实测可达：用户在专家配置解析完成之前
 * 按停止，子会话压根没被建起来（`plugin-subagent` 的 `launchOne` 直接返回被中断），
 * 收场那两帧照发，卡片与入口照样在。
 *
 * 断言落在 `data-settled` 上，不落在那两句话本身——措辞会改，"两档必须分开"不会。
 */
describe('空日志分两档说', () => {
  it('已收尾的那张卡：不再让用户等一个不会出现的记录', async () => {
    paint(portWith(async () => emptyReplay()));

    const overlay = await openLog(1);

    expect(overlay.querySelector('[data-subagent-log-empty]')?.getAttribute('data-settled')).toBe(
      'true',
    );
  });

  it('还在飞的那张卡：记录可能只是还没写下来', async () => {
    paint(portWith(async () => emptyReplay()));

    const overlay = await openLog(0);

    expect(overlay.querySelector('[data-subagent-log-empty]')?.getAttribute('data-settled')).toBe(
      'false',
    );
  });
});

/**
 * 这一屏里所有**可交互**的东西。
 *
 * 原来这条守卫只数 `input, textarea`，而它要挡的那个东西——一个「中断该子代理」的按钮
 * ——既不是 `input` 也不是 `textarea`，加进去这条用例照绿。中断恰恰是被撤销的那一套里
 * 最像会被请回来的一个，且它根本不需要输入框。
 *
 * 所以选择器要覆盖**控件这一整类**：原生表单元素、表单本身、真链接、可编辑区域，
 * 以及靠 `role` 冒充控件的那些（`MentionChip` 拿到 `onOpen` 时正是这一形态）。
 */
const CONTROLS = [
  'button',
  'input',
  'textarea',
  'select',
  'form',
  'a[href]',
  '[contenteditable]',
  '[role="button"]',
  '[role="textbox"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="link"]',
  '[role="menuitem"]',
].join(', ');

describe('只读', () => {
  it('展开的记录里没有任何回写入口', async () => {
    paint(portWith(async () => replay()));

    const overlay = await openLog(1);

    /*
     * 运行干预那一整套（发消息 / 追问 / 中断）刚被整个撤销，理由是三条机理级缺陷。
     * 这一条钉的是"它没有换个名字回来"。
     *
     * **判据：这一屏里的每一个控件都必须是一个展开开关。** 弹窗子树里的按钮只有三种
     * ——运行卡的展开、条目正文的展开、工具入参的展开——三者都带 `aria-expanded`，
     * 而任何一个新的动作按钮（中断 / 重派 / 发消息）都不会带。antd 那个关闭按钮画在
     * `[data-subagent-log-overlay]` 外面（弹窗头部），不在这一棵子树里。
     */
    const controls = [...overlay.querySelectorAll(CONTROLS)];

    // 先证明这条选择器确实选得到东西：否则下一条断言在空集上恒真。
    expect(controls.length).toBeGreaterThan(0);
    expect(
      controls.filter((node) => !node.hasAttribute('aria-expanded')).map((node) => node.tagName),
    ).toEqual([]);
  });
});

/**
 * 这一屏自己那几条裁决，**逐条钉住**。
 *
 * 三条都是文件头写下的纪律，而此前一条都没有用例守着：默认展开哪一次运行、那个对账口
 * 数的是什么、以及"不在这里编一句按平台分叉的话"。三处改坏全仓照绿。
 */
describe('这一屏自己的那几条裁决', () => {
  it('默认只展开最近那一次运行——被重派过的会话不会摊成一条长带', async () => {
    paint(portWith(async () => twoRunReplay()));

    const overlay = await openLog(1);

    const open = [...overlay.querySelectorAll('[data-replay-run]')].map((node) =>
      node.getAttribute('data-open'),
    );

    // 两次运行：第一次收起、最后一次展开。少于两次的话，全开与全关分不出来。
    expect(open).toEqual(['false', 'true']);
  });

  it('对账口数的是记录条数与运行次数两个不同的数，拿得去核', async () => {
    paint(portWith(async () => twoRunReplay()));

    const overlay = await openLog(1);
    const tally = overlay.querySelector('[data-subagent-log-tally]');

    /*
     * **两个数必须分别取自 `events` 与 `runs.length`。** 它们在这份回放里是 31 与 2
     * ——刻意不相等：相等的话，把前者错写成后者的那种改动在屏幕上毫无破绽，而这个
     * 数字存在的全部意义就是"少了记录的日志与完整的日志分得开"。
     */
    expect(tally?.getAttribute('data-events')).toBe('31');
    expect(tally?.getAttribute('data-runs')).toBe('2');
  });

  it('不在这里编一句按平台分叉的沙箱说明——那段话只有宿主答得出', async () => {
    paint(portWith(async () => sandboxReplay()));

    const overlay = await openLog(1);
    const card = overlay.querySelector('[data-run-cause="sandbox-unavailable"]');

    /*
     * 这一档的下一步里，有一条是**按平台分叉**的（宿主的 `sandboxRemedyOf`）。转录这一侧
     * 手里没有它，因此传空串——那是 `adviceOf` 认得的一档「宿主没给」，它会略去那一条。
     *
     * 判据是**条数**，不是那几条写的是什么：措辞归 `@topos/doctor`，这里只管"多没多出
     * 一条本端编的"。下面那条 `toBeGreaterThan` 是这条断言的区分力证明——真给一段话
     * 时它确实会多一条，所以数出相等就等于"确实没给"。
     */
    const withoutRemedy = replayRunAdviceOf(sandboxRun(), '')?.next.length ?? 0;
    const withRemedy = replayRunAdviceOf(sandboxRun(), '装一个本平台的沙箱后端')?.next.length ?? 0;

    expect(withRemedy).toBeGreaterThan(withoutRemedy);
    expect(card?.querySelectorAll('[data-remedy-step]')).toHaveLength(withoutRemedy);
  });
});

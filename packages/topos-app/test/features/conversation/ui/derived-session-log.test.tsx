/**
 * **执行记录入口（U11 描述符块 `derived-session`）的通用渲染契约。**
 *
 * 插件在当前会话上派生出去的那段隔离过程，中间步骤不上父会话的帧流；卡片上的执行记录入口让用户
 * 在被问起时查得到它。平台不认识任何插件：读哪条、怎么称呼、收没收尾，全由描述符块给出。
 * 夹具是中性合成 owner，帧走生产里同一条 `applyFrame`。
 *
 * 这一组用例钉的几件事：
 *
 *  1. **入口不进折叠区**——收起的卡上照样在（`ProcessShell` 的 `pinned` 槽），也不算可展开内容。
 *     入口若住在折叠区里，「已收尾」那一半就等于没有，而那一半恰恰最有价值。
 *  2. **点开读的是块里那条派生会话，并声明来处**（所属插件 = 卡片 owner），不是用户正看着的这一条。
 *  3. **画不出可读入口时整个不画**：没有端口、不是当前会话派生的、不知道卡片归谁。
 *  4. **读不到是明确降级**，**空日志按收没收尾分两档**。
 *  5. **只读**：这一屏里的每一个控件都只是展开开关。
 *  6. **这一屏自己那三条裁决**：默认只展开最近一次运行、对账口两个不同的数、不编沙箱说明。
 *
 * 断言一律落在结构标志与回调入参上，不落在文案上。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SessionReplay, SessionReplayRun } from '@topos/core/observability';
import { derivedSessionIdOf } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import type { DerivedSessionLogPort } from '@/features/conversation/model/transcript/derived-session-log.js';
import { emptyTranscript } from '@/features/conversation/model/transcript/transcript-model.js';
import type {
  GuiRow,
  TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { DerivedSessionLogProvider } from '@/features/conversation/ui/transcript/DerivedSessionLogView.js';
import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import { replayRunAdviceOf } from '@/features/diagnostics/model/session-replay-view.js';
import { presentationOf, type Presentation } from '@/shared/lib/presentation.js';

import { FIXTURE_OWNER, pluginFrameOf, rowsOfFrames } from '../../../fixtures/plugin-activity.js';

afterEach(cleanup);

const PARENT = '7f1c0b52-2f2e-4a5b-9d3c-6a0e1b2c3d4e';
const MARK = 'fixture';
const FLYING = derivedSessionIdOf(PARENT, MARK, 'flying');
const SETTLED = derivedSessionIdOf(PARENT, MARK, 'settled');
/** 别的会话派生出来的：格式合法，但不归当前会话。 */
const FOREIGN = derivedSessionIdOf('another-parent', MARK, 'settled');

const SESSION = {
  sessionId: PARENT,
  workspaceId: 'w1',
  phase: 'idle',
  pendingRequests: [],
} as never;

function logBlock(sessionId: string, settled: boolean) {
  return {
    kind: 'derived-session',
    sessionId,
    label: '查看执行记录',
    title: '执行记录',
    subject: '合成条目',
    settled,
  };
}

/**
 * 一张带执行记录入口的卡。`collapsed` 时带一段正文且初始收起——那正是"入口若在折叠区里就看不见"
 * 的那一档。
 */
function cardFrame(seq: number, key: string, sessionId: string, collapsed: boolean) {
  return pluginFrameOf(seq, pluginEventType(FIXTURE_OWNER, 'card'), {
    title: `合成卡片 ${key}`,
    key,
    initiallyExpanded: !collapsed,
    blocks: [{ kind: 'text', text: '结论：三项里第一项最合适。' }, logBlock(sessionId, collapsed)],
  });
}

function transcriptOf(rows: readonly GuiRow[]): TranscriptState {
  return { ...emptyTranscript(), rows: [...rows], lastSeq: rows.length };
}

/** 两张卡：0 是还在跑、展开着的那张；1 是已收尾、收起着的那张。 */
function twoCards(): TranscriptState {
  return transcriptOf(
    rowsOfFrames([cardFrame(1, 'a', FLYING, false), cardFrame(2, 'b', SETTLED, true)]),
  );
}

function replay(): SessionReplay {
  return {
    events: 12,
    runs: [
      {
        runId: 'derived-run-1',
        status: 'ok',
        turns: 2,
        warnings: [],
        entries: [
          { kind: 'user', seq: 1, text: '比对三项', attachments: 0 },
          { kind: 'assistant', seq: 2, text: '先读第一项', toolCalls: [] },
        ],
      },
    ],
  } as never;
}

/** 两次运行的会话：默认只展开最后那一次，只有两次以上才分得出来。 */
function twoRunReplay(): SessionReplay {
  return {
    events: 31,
    runs: [
      {
        runId: 'derived-run-1',
        status: 'interrupted',
        turns: 1,
        warnings: [],
        entries: [{ kind: 'user', seq: 1, text: '比对三项', attachments: 0 }],
      },
      {
        runId: 'derived-run-2',
        status: 'ok',
        turns: 2,
        warnings: [],
        entries: [{ kind: 'user', seq: 2, text: '重来一次', attachments: 0 }],
      },
    ],
  } as never;
}

/** 一次因为没有沙箱后端而终止的运行：它的下一步里有一段按平台分叉、只有宿主答得出。 */
function sandboxRun(): SessionReplayRun {
  return {
    runId: 'derived-run-x',
    status: 'error',
    errorCode: 'TOOL_EXECUTION_IMPOSSIBLE',
    turns: 1,
    warnings: [],
    entries: [
      {
        kind: 'assistant',
        seq: 1,
        text: '先看看这台机器上能不能跑命令',
        toolCalls: [
          { callId: 'c1', name: 'Bash', seq: 1, outcome: 'error', code: 'sandbox-unavailable' },
        ],
      },
    ],
  } as never;
}

function emptyReplay(): SessionReplay {
  return { events: 0, runs: [] } as never;
}

function portWith(load: DerivedSessionLogPort['load']): DerivedSessionLogPort {
  return { parentSessionId: PARENT, load };
}

function paint(port: DerivedSessionLogPort | undefined, transcript = twoCards()) {
  return render(
    <DerivedSessionLogProvider port={port}>
      <TranscriptPane transcript={transcript} session={SESSION} />
    </DerivedSessionLogProvider>,
  );
}

function entries(): readonly Element[] {
  return [...document.querySelectorAll('[data-derived-session-log]')];
}

async function openLog(index: number): Promise<Element> {
  await userEvent.click(entries()[index] as Element);
  await waitFor(() => {
    expect(document.querySelector('[data-derived-session-log-overlay]')).not.toBeNull();
  });
  return document.querySelector('[data-derived-session-log-overlay]') as Element;
}

describe('执行记录入口画在哪', () => {
  it('展开与收起的两张卡上都有，且收起那张不必先展开', () => {
    paint(portWith(async () => replay()));

    /*
     * 判据是"两张卡各有一个、且收起那张的正文确实没画"。入口若住在折叠区里，
     * 这一条会在只剩展开那一张时照样绿。
     */
    const cards = [...document.querySelectorAll('[data-row="view"]')];
    expect(cards).toHaveLength(2);
    expect(cards.map((card) => card.querySelector('[data-derived-session-log]') !== null)).toEqual([
      true,
      true,
    ]);
    expect(cards.map((card) => card.querySelector('[data-process-content]') !== null)).toEqual([
      true,
      false,
    ]);
  });

  it('入口不算可展开内容：只带入口的卡头是静态的，块数也不数它', () => {
    const only = transcriptOf(
      rowsOfFrames([
        pluginFrameOf(1, pluginEventType(FIXTURE_OWNER, 'card'), {
          title: '合成卡片',
          key: 'only',
          blocks: [logBlock(SETTLED, true)],
        }),
      ]),
    );
    paint(
      portWith(async () => replay()),
      only,
    );

    const card = document.querySelector('[data-row="view"]');
    expect(card?.querySelector('[data-process-static]')).not.toBeNull();
    expect(card?.querySelector('[data-process-toggle]')).toBeNull();
    expect(card?.getAttribute('data-presentation-blocks')).toBe('0');
    expect(entries()).toHaveLength(1);
  });

  it('没有回读端口时整个入口不出现，而不是点了没反应', () => {
    paint(undefined);

    expect(document.querySelectorAll('[data-row="view"]')).toHaveLength(2);
    expect(entries()).toHaveLength(0);
  });

  it('指向的不是当前会话派生出来的会话时不出现', () => {
    paint(
      portWith(async () => replay()),
      transcriptOf(rowsOfFrames([cardFrame(1, 'x', FOREIGN, true)])),
    );

    expect(document.querySelectorAll('[data-row="view"]')).toHaveLength(1);
    expect(entries()).toHaveLength(0);
  });

  it('不知道卡片归哪个插件时不出现：读的那一下要向宿主声明它', () => {
    const view = presentationOf({
      title: '合成卡片',
      blocks: [logBlock(SETTLED, true)],
    }) as Presentation;
    const port = portWith(async () => replay());

    const { rerender } = render(
      <DerivedSessionLogProvider port={port}>
        <PresentationCard view={view} />
      </DerivedSessionLogProvider>,
    );
    expect(entries()).toHaveLength(0);

    // 区分力证明：同一张卡拿到 owner 就画得出来。
    rerender(
      <DerivedSessionLogProvider port={port}>
        <PresentationCard view={view} ownerPluginId={FIXTURE_OWNER} />
      </DerivedSessionLogProvider>,
    );
    expect(entries()).toHaveLength(1);
  });
});

describe('点开之后读的是哪条日志', () => {
  it('读的是块里那条派生会话并声明所属插件，不是用户正开着的这一条', async () => {
    const load = vi.fn(async () => replay());
    paint(portWith(load));

    await openLog(1);

    expect(load.mock.calls).toEqual([[SETTLED, FIXTURE_OWNER]]);
    expect(load.mock.calls.flat()).not.toContain(PARENT);
  });

  it('两张卡各读各的，不会互相串', async () => {
    const load = vi.fn(async () => replay());
    paint(portWith(load));

    await openLog(0);

    expect(load.mock.calls).toEqual([[FLYING, FIXTURE_OWNER]]);
  });

  it('读的过程中有一档「正在读」，不是一片空白', async () => {
    paint(portWith(() => new Promise<SessionReplay>(() => undefined)));

    const overlay = await openLog(1);

    expect(overlay.querySelector('[data-derived-session-log-loading]')).not.toBeNull();
  });
});

describe('读不到时说得出发生了什么', () => {
  it('日志读不出来：摆出失败，且不与"读到了但是空的"混成一档', async () => {
    paint(
      portWith(async () => {
        throw new Error('工作区当前不可访问');
      }),
    );

    await userEvent.click(entries()[1] as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-derived-session-log-error]')).not.toBeNull();
    });
    expect(document.querySelector('[data-derived-session-log-empty]')).toBeNull();
  });

  it('日志是空的：说"还没有记录"，而不是显示成一次读取失败', async () => {
    paint(portWith(async () => emptyReplay()));

    await userEvent.click(entries()[1] as Element);

    await waitFor(() => {
      expect(document.querySelector('[data-derived-session-log-empty]')).not.toBeNull();
    });
    expect(document.querySelector('[data-derived-session-log-error]')).toBeNull();
  });
});

/**
 * 空日志还得再分成两句，分岔的依据是块上的 `settled`：已经收尾的那一条，日志要么已经写完、要么
 * 永远不会有；对它说「请稍后重新打开」是让用户去做一件永远不会兑现的事。
 */
describe('空日志分两档说', () => {
  it('已收尾的那张卡：不再让用户等一个不会出现的记录', async () => {
    paint(portWith(async () => emptyReplay()));

    const overlay = await openLog(1);

    expect(
      overlay.querySelector('[data-derived-session-log-empty]')?.getAttribute('data-settled'),
    ).toBe('true');
  });

  it('还在跑的那张卡：记录可能只是还没写下来', async () => {
    paint(portWith(async () => emptyReplay()));

    const overlay = await openLog(0);

    expect(
      overlay.querySelector('[data-derived-session-log-empty]')?.getAttribute('data-settled'),
    ).toBe('false');
  });
});

/** 这一屏里所有**可交互**的东西：原生表单元素、真链接、可编辑区域，以及靠 `role` 冒充控件的。 */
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
  it('展开的记录里没有任何回写入口：每个控件都只是展开开关', async () => {
    paint(portWith(async () => replay()));

    const overlay = await openLog(1);
    const controls = [...overlay.querySelectorAll(CONTROLS)];

    // 先证明选择器确实选得到东西：否则下一条断言在空集上恒真。
    expect(controls.length).toBeGreaterThan(0);
    expect(
      controls.filter((node) => !node.hasAttribute('aria-expanded')).map((node) => node.tagName),
    ).toEqual([]);
  });
});

describe('这一屏自己的那几条裁决', () => {
  it('默认只展开最近那一次运行', async () => {
    paint(portWith(async () => twoRunReplay()));

    const overlay = await openLog(1);

    expect(
      [...overlay.querySelectorAll('[data-replay-run]')].map((node) =>
        node.getAttribute('data-open'),
      ),
    ).toEqual(['false', 'true']);
  });

  it('对账口数的是记录条数与运行次数两个不同的数', async () => {
    paint(portWith(async () => twoRunReplay()));

    const overlay = await openLog(1);
    const tally = overlay.querySelector('[data-derived-session-log-tally]');

    // 31 与 2 刻意不相等：相等的话把前者错写成后者在屏幕上毫无破绽。
    expect(tally?.getAttribute('data-events')).toBe('31');
    expect(tally?.getAttribute('data-runs')).toBe('2');
  });

  it('不在这里编一句按平台分叉的沙箱说明——那段话只有宿主答得出', async () => {
    paint(portWith(async () => ({ events: 5, runs: [sandboxRun()] }) as never));

    const overlay = await openLog(1);
    const card = overlay.querySelector('[data-run-cause="sandbox-unavailable"]');

    const withoutRemedy = replayRunAdviceOf(sandboxRun(), '')?.next.length ?? 0;
    const withRemedy = replayRunAdviceOf(sandboxRun(), '装一个本平台的沙箱后端')?.next.length ?? 0;

    // 区分力证明：真给一段话时确实多一条，所以数出相等就等于"确实没给"。
    expect(withRemedy).toBeGreaterThan(withoutRemedy);
    expect(card?.querySelectorAll('[data-remedy-step]')).toHaveLength(withoutRemedy);
  });
});

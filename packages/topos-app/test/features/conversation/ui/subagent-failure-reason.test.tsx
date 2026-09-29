/**
 * **失败了，屏幕上要看得出为什么。**
 *
 * 现场：一张子代理卡，标题是专家名 `data-analyst`，右上角红着「失败」，
 * **卡片正文一个字都没有**。用户能看到它炸了，看不到它为什么炸——而"为什么"是他
 * （和模型）唯一能据以决定下一步的东西。
 *
 * ## 三层各自的裁决，以及为什么修的是这一层
 *
 * 原因**不在这一层丢**是要先证明的事：`@topos/plugin-subagent` 的
 * `test/subagent-failure-reason.test.ts` 跑一次**真的失败的子代理**，逐字记下了产线
 * 发出的三帧——
 *
 * ```
 * { type: 'subagent.started', id, expert: 'data-analyst', mode, task }
 * { type: 'subagent.status',  id, status: 'failed', reason: '子代理以 max_turns 收场' }
 * { type: 'subagent.report',  id, status: 'failed', summary: '' }
 * ```
 *
 * 也就是说：**原因早就在事件里**（协议 `subagent.status.reason`，`protocol/subagent.ts`
 * 明写它存在的理由就是这件事），线上编解码原样透传。丢它的是**投影**——
 * `transcript-subagent.ts` 从头到尾没读过 `event.reason`。于是修在 app，不在 core、
 * 不在插件：「模型可见即已记录」没有被破坏，不该为了一句界面文字往事件里加东西，
 * 更不该在投影层拼一句「执行失败」——那种话模型与用户都据此做不了下一步。
 *
 * ## 第二个洞：空结论把任务正文覆盖没了
 *
 * `report` 帧的 `summary` 是**必填**字段，失败时它就是空串（上面那份实录）。投影原来
 * 写的是「是字符串就拿它当 preview」——空串也是字符串，于是 `started` 帧带来的任务
 * 正文当场被抹掉。正文整个空掉的直接原因就是它，与原因缺席是**两个**洞，各修各的。
 *
 * ## 本文件的用例形态
 *
 * 帧一律用协议自己的工厂（`subagentStartedEvent` 等）造，载荷逐字取自上面那份**真实
 * 失败**的实录；随后走真正的投影（`applyFrame`）再渲染真正的卡片。
 * **不手搓 `GuiRow` 直接喂组件**——那只证明"给了原因就会显示"，证明不了原因走得到那里。
 */
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  subagentReportEvent,
  subagentStartedEvent,
  subagentStatusEvent,
  type SubagentEvent,
} from '@topos/core/protocol';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { ProcessCard } from '@/features/conversation/ui/transcript/ProcessCard.js';

afterEach(() => {
  cleanup();
});

/** 子代理标识：不透明串，不上屏。 */
const ID = 'sub-fail-1';
const EXPERT = 'data-analyst';
const TASK = '把上季度的转化率拆到渠道';
/** 逐字取自插件那一侧的真实实录，见文件头。 */
const REASON = '子代理以 max_turns 收场';

function frame(seq: number, event: SubagentEvent): never {
  return { kind: 'event', v: 1, ts: seq, runId: 'r1', seq, event } as never;
}

/** 把一串协议事件走真正的投影，取出子代理那一行。 */
function project(...events: readonly SubagentEvent[]): GuiRow {
  const state = events.reduce(
    (current, event, at) => applyFrame(current, frame(at + 1, event)),
    emptyTranscript(),
  );
  const row = state.rows.find((one) => one.kind === 'subagent');
  if (row === undefined) {
    throw new Error('投影里没有子代理那一行');
  }
  return row;
}

/** 现场那次失败：起来 → 失败（带原因）→ 报告（空结论）。 */
function failedRun(): GuiRow {
  return project(
    subagentStartedEvent({ id: ID, expert: EXPERT, mode: 'one-shot', task: TASK }),
    subagentStatusEvent({ id: ID, status: 'failed', reason: REASON }),
    subagentReportEvent({ id: ID, status: 'failed', summary: '' }),
  );
}

function paint(row: GuiRow): HTMLElement {
  render(<ProcessCard row={row} />);
  const card = document.querySelector<HTMLElement>('[data-row="subagent"]');
  if (card === null) {
    throw new Error('没有画出子代理那张卡');
  }
  return card;
}

describe('失败的子代理：原因走得到屏幕上', () => {
  it('投影留住了收场原因，一个字不改地留住', () => {
    expect(failedRun().reason).toBe(REASON);
  });

  it('失败卡默认收起，主动展开后仍能读到完整原因', () => {
    const row = failedRun();
    const card = paint(row);

    expect(card.getAttribute('data-process-open')).toBe('false');
    expect(card.querySelector('[data-process-detail="reason"]')).toBeNull();

    fireEvent.click(card.querySelector('[data-process-toggle]') as HTMLElement);
    const said = card.querySelector('[data-process-detail="reason"]');

    /*
     * 断的是**那段原因文本到得了这一层**，不是它被排成什么样：措辞归运行时，
     * 版式归 CSS。两者都不该被冻进用例。
     */
    expect(said?.textContent).toBe(REASON);
    expect(card.getAttribute('data-process-open')).toBe('true');

    fireEvent.click(card.querySelector('[data-process-toggle]') as HTMLElement);
    expect(card.getAttribute('data-process-open')).toBe('false');

    cleanup();
    const remounted = paint(row);
    expect(remounted.getAttribute('data-process-open')).toBe('false');
    expect(remounted.querySelector('[data-process-detail="reason"]')).toBeNull();
  });

  it('空结论不许把任务正文抹掉——那是它在干什么唯一的痕迹', () => {
    const row = failedRun();

    expect(row.preview).toBe(TASK);
  });

  it('顺利收场的那次不摆原因块，也不因此自己展开', () => {
    const done = project(
      subagentStartedEvent({ id: ID, expert: EXPERT, mode: 'one-shot', task: TASK }),
      subagentStatusEvent({ id: ID, status: 'completed' }),
      subagentReportEvent({ id: ID, status: 'completed', summary: '渠道 A 占七成' }),
    );
    const card = paint(done);

    expect(done.reason).toBeUndefined();
    expect(card.querySelector('[data-process-detail="reason"]')).toBeNull();
    expect(card.getAttribute('data-process-open')).toBe('false');
  });
});

describe('"这次没有原因"与"原因是一句空话"不是同一件事', () => {
  it('帧里没写这个键：行上也没有这个字段，卡上也没有这个属性', () => {
    const row = project(subagentStatusEvent({ id: ID, status: 'failed' }));

    expect(Object.hasOwn(row, 'reason')).toBe(false);
    expect(paint(row).hasAttribute('data-fail-reason')).toBe(false);
  });

  it('帧里写了这个键但内容是空串：行上留着空串，卡上那个属性在、值是空的', () => {
    /*
     * 空串必须与缺席分得开。合成一类的话，"上游把原因说漏了"与"上游明确表示无可奉告"
     * 在整条链上再也没有任何一处分得出——而前者是缺陷、后者是事实，处置完全不同。
     * 协议的工厂对 `reason: ''` 会写下这个键（`optional` 只挡 `undefined`）。
     */
    const row = project(subagentStatusEvent({ id: ID, status: 'failed', reason: '' }));

    expect(row.reason).toBe('');
    expect(paint(row).getAttribute('data-fail-reason')).toBe('');
  });
});

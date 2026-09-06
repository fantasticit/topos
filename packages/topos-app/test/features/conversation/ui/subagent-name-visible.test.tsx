/**
 * **派出去的那一位，名字得在屏幕上。**
 *
 * 实测形态：一屏卡片全是子代理，而"是谁"说不出来。三处各漏一半：
 *
 *  1. **工具行的摘要出裸标识**。子代理行显示「调研员」，紧挨着的「派出专家」
 *     「等待专家」两张工具卡显示 `researcher`——同一位专家在同一屏上两个名字，
 *     后一个还是写给模型看的标识。上一轮 `tool-input.ts` 那批只做到「uuid → 标识」，
 *     没做到「标识 → 称呼」。
 *  2. **只收到状态帧时整行消失**。协议里三帧都带定位信息，正是因为**断线续传后
 *     才接上来的消费者可能从未见过开始帧**（`protocol/subagent.ts` 与 `member.ts`
 *     写得一字不差）；而投影兜底那条按"有没有正文"过滤，于是那一行连同它的转圈
 *     一起从屏幕上消失——用户看到的是"没有人在跑"。
 *  3. **看板名册对空名字没有兜底**，画出一张只有图标的空卡。
 *
 * 判据落在**行为**上：名字（或退路）真的上了屏，且**不透明标识一个字符都不上屏**。
 * 中文称呼一律从 `expertIdentityOf` 取，不写死文案——那张表是资产自己的称呼，
 * 不是这里发明的。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { toolSummaryOf } from '@/features/conversation/model/transcript/tool-input.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { expertIdentityOf } from '@/shared/lib/agent-identity.js';

afterEach(() => {
  cleanup();
});

/** 子代理标识：**不透明，写给模型看的**。它一个字符都不该出现在屏幕上。 */
const SUBAGENT_ID = '1391874d-6d2c-492a-b09e-f47ecf18f77a';

/** 帧的形状由协议定；这里只关心投影看见了什么。 */
function frame(seq: number, event: Record<string, unknown>): never {
  return { kind: 'event', v: 1, ts: seq, runId: 'r1', seq, event } as never;
}

function feed(...events: readonly Record<string, unknown>[]): TranscriptState {
  return events.reduce(
    (state, event, at) => applyFrame(state, frame(at + 1, event)),
    emptyTranscript(),
  );
}

function paint(state: TranscriptState): string {
  render(<TranscriptPane transcript={state} session={undefined} />);
  return document.querySelector('[data-view="transcript"]')?.textContent ?? '';
}

function titlesOf(): readonly string[] {
  return [...document.querySelectorAll('[data-process-title]')].map(
    (node) => node.getAttribute('data-process-title') ?? '',
  );
}

describe('工具行的摘要出的是称呼，不是标识', () => {
  it('派出专家：摘要里的专家是给人看的称呼', () => {
    expect(toolSummaryOf('subagent_start', { expert: 'researcher', task: '查端点定价' })).toBe(
      `${expertIdentityOf('researcher').label} · 查端点定价`,
    );
  });

  it('等待专家：回查到的那个标识也要换成称呼', () => {
    const lookup = { expertName: (id: string) => (id === SUBAGENT_ID ? 'researcher' : undefined) };

    expect(toolSummaryOf('subagent_wait', { id: SUBAGENT_ID }, lookup)).toBe(
      expertIdentityOf('researcher').label,
    );
  });

  it('用户自己写的专家原样显示——认不出的不硬造', () => {
    expect(toolSummaryOf('subagent_start', { expert: 'cost-analyst', task: '算账' })).toBe(
      'cost-analyst · 算账',
    );
  });

  it('接线：一条 subagent_wait 帧走到卡片上，摆的是称呼不是 uuid', () => {
    const state = feed(
      { type: 'subagent.started', id: SUBAGENT_ID, expert: 'researcher', task: '查端点定价' },
      { type: 'tool.started', callId: 'c1', name: 'subagent_wait', input: { id: SUBAGENT_ID } },
    );
    paint(state);
    const summaries = [...document.querySelectorAll('[data-process-summary]')].map(
      (node) => node.getAttribute('data-process-summary') ?? '',
    );

    expect(summaries).toContain(expertIdentityOf('researcher').label);
    /*
     * 判据落在**标题栏那一行**上。折叠区里那份入参正文是原样的 JSON（`argsText`），
     * uuid 在里面是应该的——那是这次调用真实的载荷，它存在的理由正是"没有输出的
     * 工具靠它才有得可展开"。这条要钉的是**摘要不许出标识**。
     */
    expect(summaries.some((one) => one.includes(SUBAGENT_ID))).toBe(false);
    expect(titlesOf().some((one) => one.includes(SUBAGENT_ID))).toBe(false);
  });
});

describe('续传：没见过开始帧，那一行仍然在屏幕上', () => {
  it('只收到 subagent.status，子代理那一行照样画得出来', () => {
    const state = feed({ type: 'subagent.status', id: SUBAGENT_ID, status: 'running' });
    const screen = paint(state);

    expect(document.querySelectorAll('[data-row="subagent"]')).toHaveLength(1);
    // 名字编不出来时也**绝不**把不透明标识摆给用户看。
    expect(screen.includes(SUBAGENT_ID)).toBe(false);
    expect(titlesOf().every((title) => title.trim() !== '')).toBe(true);
  });

  it('只收到 member.status，成员那一行照样画得出来', () => {
    const state = feed({
      type: 'member.status',
      member: '阿岚',
      workItemId: 'wi-77ab04',
      status: 'running',
    });
    const screen = paint(state);

    // 成员归黑板卡的名册（`TeamBoard.tsx`）——续传时只收到状态帧的那一位也得在册。
    expect(document.querySelectorAll('[data-member-roster] [data-member-name]')).toHaveLength(1);
    expect(screen.includes('wi-77ab04')).toBe(false);
    expect(screen.includes('阿岚')).toBe(true);
  });

  it('先状态后开始也接得上：名字一到就补上，不被状态帧抹掉', () => {
    const state = feed(
      { type: 'subagent.status', id: SUBAGENT_ID, status: 'running' },
      { type: 'subagent.started', id: SUBAGENT_ID, expert: 'researcher', task: '查端点定价' },
    );
    paint(state);

    expect(titlesOf()).toContain(expertIdentityOf('researcher').label);
  });
});

describe('名字空掉时那张卡不是空的', () => {
  const NAMELESS: readonly GuiRow[] = [
    { id: `subagent-${SUBAGENT_ID}`, kind: 'subagent', seq: 1, frozen: false, status: 'running' },
    {
      id: 'member::::wi-77ab04',
      kind: 'member',
      seq: 2,
      frozen: false,
      expert: 'researcher',
      status: 'running',
    },
  ];

  it('子代理那张卡与黑板名册都说得出一个可读的称呼，且不摆不透明标识', () => {
    paint({ ...emptyTranscript(), rows: [...NAMELESS], lastSeq: 2 });
    // 名字那一格单独取：整张卡的 textContent 还带着「运行中」，空名字也照样非空。
    const expert = document.querySelector('[data-row="subagent"] [data-process-title]');
    const member = document.querySelector('[data-member-roster] [data-roster-name]');

    expect((expert?.textContent ?? '').trim()).not.toBe('');
    expect((member?.textContent ?? '').trim()).not.toBe('');
    expect((document.body.textContent ?? '').includes(SUBAGENT_ID)).toBe(false);
    expect((document.body.textContent ?? '').includes('wi-77ab04')).toBe(false);
  });
});

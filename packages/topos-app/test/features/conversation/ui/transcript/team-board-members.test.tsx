/**
 * **名册上的「成员」不是插件派出去的那段过程。**
 *
 * 两者不是同一种东西：插件派出去的是一段一次性的隔离过程（转录里一张通用插件卡），
 * 成员是团里的长期身份（具名、受编排权约束、结论走黑板）。混成一堆，用户就再也
 * 分不出屏幕上这一位是哪一种。
 *
 * 转录里两者**各画各的**：成员归进那一次派活的黑板卡（名册 + 留言），插件卡仍是
 * 它自己那张卡。每条用例的行里两种都有：只有成员时，"成员没混进插件卡那段"
 * 在"压根没有插件卡"的情况下也成立，那是一条假绿。插件卡用中性合成 owner。
 *
 * 判据是结构（名册段、成员名 / 专家两个字段都在）与"没有裸标识上屏"，不断言静态文案。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  membersOf,
  signerIdentityOf,
} from '@/features/conversation/model/activity/team-experts.js';
import { emptyTranscript } from '@/features/conversation/model/transcript/transcript-model.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { expertIdentityOf, memberIdentityOf, toneOfName } from '@/shared/lib/agent-identity.js';
import { processState } from '@/shared/lib/process-names.js';
import { pluginEventType } from '@topos/plugin-contract';

import {
  FIXTURE_OWNER,
  pluginFrameOf,
  rowsOfFrames,
} from '../../../../fixtures/plugin-activity.js';

afterEach(() => {
  cleanup();
});

/** 工作项标识：**不透明，写给模型看的**。它一个字符都不该出现在屏幕上。 */
const WORK_ITEM_ID = 'wi-1391874d-6d2c';

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

const ROWS: readonly GuiRow[] = [
  ...rowsOfFrames([
    pluginFrameOf(1, pluginEventType(FIXTURE_OWNER, 'card'), {
      title: '合成条目',
      key: 'k1',
      activity: { kindLabel: '合成条目', status: 'running' },
    }),
  ]),
  {
    id: `member::阿岚::${WORK_ITEM_ID}`,
    kind: 'member',
    seq: 2,
    frozen: false,
    name: '阿岚',
    expert: 'researcher',
    preview: '把协议闸门核一遍',
    status: 'running',
  },
  {
    id: 'member::小满::wi-77ab04',
    kind: 'member',
    seq: 3,
    frozen: true,
    name: '小满',
    // 同一个专家出现在两个位置上：只显示专家名会把这两位画成同一行。
    expert: 'researcher',
    preview: '数据来源都对得上',
    status: 'completed',
  },
  { id: 'text-1', kind: 'text', seq: 4, frozen: true, text: '既不是成员也不是插件卡' },
];

function transcript(): TranscriptState {
  return { ...emptyTranscript(), rows: [...ROWS], lastSeq: 4 };
}

function paint(): void {
  render(<TranscriptPane transcript={transcript()} session={IDLE} />);
}

describe('成员与插件卡在转录里分开', () => {
  it('取成员的那支不把插件卡算进来，工作项标识也认得回来', () => {
    expect(membersOf(ROWS).map((one) => one.member)).toEqual(['阿岚', '小满']);
    expect(membersOf(ROWS).map((one) => one.workItemId)).toEqual([WORK_ITEM_ID, 'wi-77ab04']);
  });

  it('成员进黑板卡的名册，插件卡仍是自己那张卡，谁也不在对方那一段里', () => {
    paint();

    expect(document.querySelectorAll('[data-member-roster] [data-member-name]')).toHaveLength(2);
    expect(document.querySelectorAll('[data-row="view"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-team-board] [data-row="view"]')).toHaveLength(0);
    expect(document.querySelectorAll('[data-row="member"]')).toHaveLength(0);
  });

  it('同专家的两个成员是两张卡，且看得出不是同一位', () => {
    paint();

    const texts = [...document.querySelectorAll('[data-member-roster] [data-roster-name]')].map(
      (node) => node.textContent ?? '',
    );

    expect(texts).toHaveLength(2);
    expect(texts[0]).not.toBe(texts[1]);
    expect(texts[0]?.includes('阿岚')).toBe(true);
    expect(texts[1]?.includes('小满')).toBe(true);
  });

  it('成员名之外还说得出它用的是哪位专家的本事', () => {
    paint();

    const row = document.querySelector('[data-member-name="阿岚"]');

    expect(row?.getAttribute('data-member-expert')).toBe('researcher');
    expect((row?.textContent ?? '').includes(expertIdentityOf('researcher').label)).toBe(true);
  });

  it('屏幕上没有裸标识，也没有英文状态枚举', () => {
    paint();

    const text = document.querySelector('[data-member-roster]')?.textContent ?? '';

    expect(text.includes(WORK_ITEM_ID)).toBe(false);
    expect(text.includes('running')).toBe(false);
    expect(text.includes(processState('running'))).toBe(true);
  });
});

describe('留言的落款认的是名册，不是专家表', () => {
  /**
   * **名册里没有的那个人（团长自己写的那条）不许去专家表里认亲。**
   *
   * `by` 是成员名，与内置专家 id 重名只是重名——顺着认下去，屏幕上会把一句
   * 「lead 说的」写成一位并不在这个团里的专家的称呼，而那是一句假话。
   */
  it('名册里查不到的落款按名字定色、名字原样显示', () => {
    const outsider = signerIdentityOf('writer', membersOf(ROWS));

    expect(outsider.label).toBe('writer');
    expect(outsider.label).not.toBe(expertIdentityOf('writer').label);
    expect(outsider.tone).toBe(toneOfName('writer'));
  });

  it('名册里查得到就跟着那一位走——落款与名册同一个身份', () => {
    const members = membersOf(ROWS);

    expect(signerIdentityOf('阿岚', members)).toEqual(memberIdentityOf('阿岚', 'researcher'));
  });
});

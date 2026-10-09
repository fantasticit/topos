/**
 * **转录里的成员也得看得出是成员。**
 *
 * 投影把 `member.*` 落成了自己的一类行，但界面若不认这一类，它在转录里就是一片空白
 * （`AssistantBodyRow` 兜底返回 `null`）——成员跑起来了，用户仍然只看到一条工作项
 * 自己变了颜色。
 *
 * 成员现在归进那一次派活的**团队黑板卡**（`TeamBoard.tsx`）：一轮派出去的几个人
 * 是一次派活，一人一张孤卡摆在转录里只是把这队人拆碎。这条用例守的是**它没被拆碎、
 * 也没跟插件卡混成一类**，以及三件老规矩——名字是成员名、专家摆在旁边、
 * 不透明的工作项标识一个字符都不上屏。
 *
 * 帧流里**两种都有**：只有成员时，"成员那张卡不是插件卡"在"压根没有插件卡"的情况下
 * 也成立，是一条假绿。插件卡用中性合成 owner。
 */
import { memberWire } from '../../../../fixtures/member-wire.js';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { expertIdentityOf } from '@/shared/lib/agent-identity.js';
import { processState } from '@/shared/lib/process-names.js';
import type { ServerFrame } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import { FIXTURE_OWNER, pluginFrameOf } from '../../../../fixtures/plugin-activity.js';

afterEach(cleanup);

/** 不透明的工作项标识：一个字符都不该上屏。 */
const WORK_ITEM_ID = 'wi-1391874d-6d2c';

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function event(seq: number, body: Record<string, unknown>): ServerFrame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: memberWire(body) } as never;
}

function transcript(): TranscriptState {
  return [
    pluginFrameOf(1, pluginEventType(FIXTURE_OWNER, 'card'), {
      title: '合成条目',
      key: 'k1',
      activity: { kindLabel: '合成条目', status: 'running' },
    }),
    event(2, {
      type: 'member.started',
      member: '阿岚',
      workItemId: WORK_ITEM_ID,
      expert: 'researcher',
      task: '把协议闸门核一遍',
      execution: { kind: 'local-cli', provider: 'claude' },
    }),
  ].reduce(applyFrame, emptyTranscript());
}

describe('转录里的成员', () => {
  it('成员归黑板卡的名册，插件卡仍是自己那张卡——两者认得出不是同一类', () => {
    const { container } = render(<TranscriptPane transcript={transcript()} session={IDLE} />);

    expect(container.querySelector('[data-team-board] [data-member-name="阿岚"]')).not.toBeNull();
    expect(container.querySelector('[data-row="view"]')).not.toBeNull();
    // 插件卡不许被顺手卷进黑板卡：它不在名单上、也不往黑板写一个字。
    expect(container.querySelector('[data-team-board] [data-row="view"]')).toBeNull();
  });

  it('名字是成员名，专家摆在旁边——两个字段都说得出来', () => {
    const { container } = render(<TranscriptPane transcript={transcript()} session={IDLE} />);
    const card = container.querySelector('[data-member-name="阿岚"]');

    expect(card?.querySelector('[data-roster-name]')?.textContent).toBe('阿岚');
    expect(card?.getAttribute('data-member-expert')).toBe('researcher');
    expect((card?.textContent ?? '').includes(expertIdentityOf('researcher').label)).toBe(true);
  });

  /**
   * **成员名与专家名相同时，别把同一个词摆两遍。**
   *
   * 两格各自回答一个问题（团里的哪个位置 / 这个位置上用的是谁的本事），所以两个
   * 都要——这条没变。但团队配置里成员名**常常就是专家标识**（`data-analyst` 既是
   * 位置也是本事），那时并排出现两个一模一样的词，读起来像两件事，而且白占掉
   * 一张窄卡里最宝贵的横向空间（实测把状态徽章挤成了竖排的两个字）。
   *
   * 同一条规矩在 `ProcessCard.tsx` 里已经对「类别标签 vs 标题」写过一次：
   * 「同一个词并排出现两次，读起来像两件事」。这里是它漏掉的另一对。
   */
  it('成员名与专家名相同时，那个词只出现一次', () => {
    const same = [
      event(1, {
        type: 'member.started',
        member: 'data-analyst',
        workItemId: WORK_ITEM_ID,
        expert: 'data-analyst',
        task: '看市场数据',
      }),
    ].reduce(applyFrame, emptyTranscript());
    const { container } = render(<TranscriptPane transcript={same} session={IDLE} />);
    const card = container.querySelector('[data-member-name="data-analyst"]');

    // 名字那一格照旧在。
    expect(card?.querySelector('[data-roster-name]')?.textContent).toBe('data-analyst');
    // 但整张卡的抬头里，这个词只数得出一个。
    const meta = card?.querySelector('[data-member-meta]')?.textContent ?? '';
    expect(meta.split('data-analyst').length - 1).toBe(1);
  });

  it('卡片上没有裸的工作项标识，状态也翻译过', () => {
    const { container } = render(<TranscriptPane transcript={transcript()} session={IDLE} />);
    const text = container.querySelector('[data-member-name="阿岚"]')?.textContent ?? '';

    expect(text.includes(WORK_ITEM_ID)).toBe(false);
    expect(text.includes('running')).toBe(false);
    expect(text.includes(processState('running'))).toBe(true);
  });

  it('成员卡显示事件记录的执行环境，而不是根据名字猜测', () => {
    const { container } = render(<TranscriptPane transcript={transcript()} session={IDLE} />);
    const card = container.querySelector('[data-member-name="阿岚"]');

    expect(card?.getAttribute('data-execution-kind')).toBe('local-cli');
    expect(card?.getAttribute('data-execution-provider')).toBe('claude');
    expect(card?.querySelector('[data-member-runtime]')).not.toBeNull();
    expect(card?.querySelector('[data-agent-product-icon="claude"]')).not.toBeNull();
  });
});

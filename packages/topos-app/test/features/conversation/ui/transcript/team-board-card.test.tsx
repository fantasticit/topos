/**
 * **黑板是运行时产物，它属于对话流。**
 *
 * 此前它只长在连接器页那排页签里，而那一排是**工作区级的静态目录**（技能、专家、
 * 插件）。用户派出一队人之后，对话流里只有几张各自转圈的成员卡，"这队人现在到
 * 哪一步了、谁得出了什么结论"在转录里一个字都没有——要看得切走页面去翻一个抽屉。
 *
 * ## 出现时机是**派发那一刻**，不是"有人留言了"
 *
 * 成员的结论按设计要到**收场**才追加上黑板（`prompts/35-team.md`）。等留言才画卡，
 * 那么派出去到第一个人收场之间的整段时间里屏幕上什么都没有，而那正是用户最想知道
 * "人都在哪"的时候。所以卡片一开始就有实质内容：**成员名册 + 各自当前状态**，
 * 留言随各人陆续收场往下半截追加。
 *
 * 判据落在结构与状态属性上（`data-team-board` / `data-member-status` /
 * `data-board-topic`），不断言文案、不断言颜色。
 */
import { memberWire } from '../../../../fixtures/member-wire.js';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { TeamBoardData } from '@/features/conversation/model/activity/team-board-data.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { expertIdentityOf, memberIdentityOf } from '@/shared/lib/agent-identity.js';
import { processState } from '@/shared/lib/process-names.js';

afterEach(() => {
  cleanup();
});

/** 工作项标识：**不透明，写给模型看的**。它一个字符都不该上屏。 */
const LAN_WORK = 'wi-1391874d-6d2c';
const MAN_WORK = 'wi-77ab04';

const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;

function frame(seq: number, event: Record<string, unknown>): never {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: memberWire(event) } as never;
}

function feed(...events: readonly Record<string, unknown>[]): TranscriptState {
  return events.reduce(
    (state, event, at) => applyFrame(state, frame(at + 1, event)),
    emptyTranscript(),
  );
}

/** 刚派出去：两个人都在跑，谁也没收场，黑板上一个字都还没有。 */
function dispatched(): TranscriptState {
  return feed(
    {
      type: 'member.started',
      member: '阿岚',
      workItemId: LAN_WORK,
      expert: 'researcher',
      task: '把协议闸门核一遍',
    },
    {
      type: 'member.started',
      member: '小满',
      workItemId: MAN_WORK,
      expert: 'sre-oncall',
      task: '值班记录对一遍',
    },
  );
}

function boardOf(
  entries: TeamBoardData['entries'],
  cursor: TeamBoardData['cursor'] = {},
): TeamBoardData {
  return { topics: [...new Set(entries.map((entry) => entry.topic))], entries, cursor };
}

function rosterOf(): readonly Element[] {
  return [
    ...document.querySelectorAll('[data-team-board] [data-member-roster] [data-member-name]'),
  ];
}

describe('派发那一刻黑板就在转录里', () => {
  it('谁都还没收场，卡片已经带着整份名册', () => {
    render(<TranscriptPane transcript={dispatched()} session={IDLE} />);

    expect(document.querySelector('[data-team-board]')).not.toBeNull();
    expect(rosterOf()).toHaveLength(2);
    expect(rosterOf().map((node) => node.getAttribute('data-member-status'))).toEqual([
      'running',
      'running',
    ]);
  });

  it('一轮派出去的几个人共用一张卡，不是一人一张', () => {
    render(<TranscriptPane transcript={dispatched()} session={IDLE} />);

    expect(document.querySelectorAll('[data-team-board]')).toHaveLength(1);
  });

  it('屏幕上没有裸的工作项标识，状态也翻译过', () => {
    render(<TranscriptPane transcript={dispatched()} session={IDLE} />);
    const text = document.querySelector('[data-team-board]')?.textContent ?? '';

    expect(text.includes(LAN_WORK)).toBe(false);
    expect(text.includes('running')).toBe(false);
    expect(text.includes(processState('running'))).toBe(true);
  });

  it('认不出的专家原样显示标识——不吞掉也不编一个名字', () => {
    render(<TranscriptPane transcript={dispatched()} session={IDLE} />);
    const card = document.querySelector('[data-member-name="小满"]');

    expect(card?.getAttribute('data-member-expert')).toBe('sre-oncall');
    expect((card?.textContent ?? '').includes(expertIdentityOf('sre-oncall').label)).toBe(true);
  });
});

describe('状态随成员收场变，跑砸的看得出是跑砸了', () => {
  it('一个失败一个做完，两张卡的状态各是各的', () => {
    const state = [
      {
        type: 'member.report',
        member: '阿岚',
        workItemId: LAN_WORK,
        status: 'failed',
        summary: '端点连不上',
      },
      {
        type: 'member.report',
        member: '小满',
        workItemId: MAN_WORK,
        status: 'completed',
        summary: '对上了',
      },
    ].reduce((prev, event, at) => applyFrame(prev, frame(at + 3, event)), dispatched());

    render(<TranscriptPane transcript={state} session={IDLE} />);

    expect(
      document.querySelector('[data-member-name="阿岚"]')?.getAttribute('data-member-status'),
    ).toBe('failed');
    expect(
      document.querySelector('[data-member-name="小满"]')?.getAttribute('data-member-status'),
    ).toBe('completed');
  });

  /**
   * 协议给成员定了四档：`running` / `completed` / `failed` / `interrupted`
   * （`@topos/core/protocol` 的 `MEMBER_VIEW_STATUSES`）。三个终态在屏幕上必须
   * **各说各的**——都翻成同一个词，等于把"回来了"和"炸了"画成一件事。
   */
  it('被打断也说得出一句人话，三个终态互不相同', () => {
    const state = applyFrame(
      dispatched(),
      frame(3, {
        type: 'member.report',
        member: '阿岚',
        workItemId: LAN_WORK,
        status: 'interrupted',
      }),
    );

    render(<TranscriptPane transcript={state} session={IDLE} />);
    const text = document.querySelector('[data-member-name="阿岚"]')?.textContent ?? '';

    expect(text.includes('interrupted')).toBe(false);
    expect(text.includes(processState('interrupted'))).toBe(true);
    expect(new Set(['completed', 'failed', 'interrupted'].map(processState)).size).toBe(3);
  });
});

describe('留言区只画还没有别处说过的那些（D13）', () => {
  /**
   * **同一份结论一屏只出现一次。**
   *
   * 成员的结论此刻就在他自己那张卡上（`member.report` 的 `summary` 覆盖了
   * `preview`）。留言区再按主题画一遍，屏幕上就是同一段文字的两份——而它们还会随着
   * 增量拉取各自漂移（`rules/ux-design-principles.md` §4.1）。
   *
   * 判据落在**节点在不在**上：留言区仍然在场（`data-board-entries`），只是这一条
   * 不再进去。
   */
  it('成员的结论只在他自己那张卡上，留言区不再画第二遍', () => {
    const settled = applyFrame(
      dispatched(),
      frame(3, {
        type: 'member.report',
        member: '阿岚',
        workItemId: LAN_WORK,
        status: 'completed',
        summary: '闸门对得上',
      }),
    );
    render(
      <TranscriptPane
        transcript={settled}
        session={IDLE}
        board={boardOf([{ seq: 1, by: '阿岚', topic: LAN_WORK, content: '闸门对得上', at: 7 }])}
      />,
    );

    expect(document.querySelector(`[data-board-topic="${LAN_WORK}"]`)).toBeNull();
    expect(
      document.querySelector('[data-member-name="阿岚"] [data-member-body]')?.textContent,
    ).toContain('闸门对得上');
  });

  /**
   * **判据反过来之后，无主的那些必须画出来。**
   *
   * 团长自己起的主题只有这一处落点：它不属于名册里任何一位，成员卡上也没有它。
   * 上一条若被实现成"留言区整个不画了"，这一条会红。
   */
  it('不属于名册里任何一位的留言摆在这张卡上', () => {
    render(
      <TranscriptPane
        transcript={dispatched()}
        session={IDLE}
        board={boardOf([
          { seq: 1, by: '阿岚', topic: LAN_WORK, content: '闸门对得上', at: 7 },
          { seq: 2, by: 'lead', topic: '收尾前的共识', content: '两条线索对上了', at: 8 },
        ])}
      />,
    );

    expect(document.querySelectorAll('[data-team-board] [data-entry-seq]')).toHaveLength(1);
    expect(document.querySelector('[data-board-topic="收尾前的共识"]')).not.toBeNull();
  });

  /**
   * **别的那一拨人的主题不许当成"无主"画出来。**
   *
   * 一次会话可以派好几拨人，每拨各有各的一张卡。只按本卡的名册判，第二张卡会把
   * 第一拨人的主题画出来——而主题就是**工作项标识**，那是写给模型看的不透明串，
   * 屏幕上一个字符都不该有（§5.1）。
   */
  it('另一拨成员的主题不出现在这张卡上，屏幕上也没有工作项标识', () => {
    const twoBatches = applyFrame(
      dispatched(),
      frame(3, {
        type: 'member.started',
        member: '子墨',
        workItemId: 'wi-第二拨',
        expert: 'researcher',
        task: '第二拨的活',
      }),
    );
    render(
      <TranscriptPane
        transcript={twoBatches}
        session={IDLE}
        board={boardOf([
          { seq: 1, by: '子墨', topic: 'wi-第二拨', content: '第二拨的结论', at: 9 },
        ])}
      />,
    );

    expect(document.querySelector('[data-board-topic="wi-第二拨"]')).toBeNull();
    expect(document.querySelector('[data-team-board]')?.textContent ?? '').not.toContain(
      'wi-第二拨',
    );
  });

  /**
   * **落款与名册上那一位是同一个人：同名同色。**
   *
   * `entry.by` 是**成员名**（`composition/member.ts` 的 `postToBoard` 写的就是它），
   * 不是专家标识。拿它去查专家表，撞上内置专家 id 的成员名（`reviewer` / `writer`
   * 这种，英文团队里再常见不过）当场分裂成两个人：名册上写「reviewer」一种颜色，
   * 同一张卡下半截的落款写「审阅员」另一种颜色，而它们是同一位。
   */
  it('留言的落款与名册上那一位同名同色——撞上内置专家名也不分裂成两个人', () => {
    const roster = feed(
      {
        type: 'member.started',
        member: 'reviewer',
        workItemId: LAN_WORK,
        expert: 'fact-checker',
        task: '把闸门核一遍',
      },
      {
        type: 'member.report',
        member: 'reviewer',
        workItemId: LAN_WORK,
        status: 'completed',
        summary: '对得上',
      },
    );
    render(
      <TranscriptPane
        transcript={roster}
        session={IDLE}
        board={boardOf([
          { seq: 1, by: 'reviewer', topic: '收尾前的共识', content: '对得上', at: 7 },
        ])}
      />,
    );
    const card = document.querySelector('[data-member-roster] [data-member-name="reviewer"]');
    const entry = document.querySelector('[data-entry-by="reviewer"]');

    expect(entry?.getAttribute('data-tone')).toBe(card?.getAttribute('data-tone'));
    expect(entry?.textContent?.includes(memberIdentityOf('reviewer', 'fact-checker').label)).toBe(
      true,
    );
    // 名册上写的是成员名，落款不许改口叫成另一个称呼。
    expect(entry?.textContent?.includes(expertIdentityOf('reviewer').label)).toBe(false);
  });

  it('本机成员的黑板留言复用同一个产品图标', () => {
    const roster = feed({
      type: 'member.started',
      member: 'Claude Code',
      workItemId: LAN_WORK,
      expert: 'local-claude-code',
      task: '说明自己的身份',
      execution: { kind: 'local-cli', provider: 'claude' },
    });
    render(
      <TranscriptPane
        transcript={roster}
        session={IDLE}
        board={boardOf([
          { seq: 1, by: 'Claude Code', topic: '收尾前的共识', content: '我是 Claude Code', at: 7 },
        ])}
      />,
    );

    expect(
      document.querySelector('[data-member-roster] [data-agent-product-icon="claude"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-entry-by="Claude Code"] [data-agent-product-icon="claude"]'),
    ).not.toBeNull();
  });

  /**
   * **未读会回落**——这是这一格存在的全部理由（`topos-team-orchestration` D3）。
   *
   * 黑板是只追加的流，累计写入数只增不减，答不了「现在该做什么」。加上游标之后，
   * 同一块板在"读过"前后必须给出不同的数：**只断言"数得出 2"的用例，那个坏计数器
   * 一样能过**。
   */
  it('未读随游标回落——读过的不再算未读，同主题再写一条又冒出来', () => {
    const entries: TeamBoardData['entries'] = [
      { seq: 1, by: '阿岚', topic: '收尾前的共识', content: '闸门对得上', at: 7 },
      { seq: 2, by: '小满', topic: '交接清单', content: '值班记录对上了', at: 8 },
    ];
    const unreadOf = (): string | null | undefined =>
      document.querySelector('[data-board-unread]')?.getAttribute('data-board-unread');

    render(<TranscriptPane transcript={dispatched()} session={IDLE} board={boardOf(entries)} />);
    expect(unreadOf()).toBe('2');

    cleanup();
    render(
      <TranscriptPane
        transcript={dispatched()}
        session={IDLE}
        board={boardOf(entries, { 收尾前的共识: 1, 交接清单: 2 })}
      />,
    );
    expect(unreadOf()).toBe('0');

    cleanup();
    render(
      <TranscriptPane
        transcript={dispatched()}
        session={IDLE}
        board={boardOf(
          [...entries, { seq: 3, by: '阿岚', topic: '收尾前的共识', content: '改口了', at: 9 }],
          { 收尾前的共识: 1, 交接清单: 2 },
        )}
      />,
    );
    expect(unreadOf()).toBe('1');
  });

  it('板上还是空的时候，名册照样在——那是"还没有人收场"，不是"这个团队没有黑板"', () => {
    render(<TranscriptPane transcript={dispatched()} session={IDLE} board={boardOf([])} />);

    expect(rosterOf()).toHaveLength(2);
    expect(document.querySelector('[data-board-entries]')?.getAttribute('data-board-entries')).toBe(
      '0',
    );
  });
});

describe('接线：App 把黑板喂进转录', () => {
  it('走到转录路由时，live 里那块板真的到了卡片上', async () => {
    const { App } = await import('@/app/App.js');
    const { initialState } = await import('@/app/composition/app-state.js');
    const { createFakeHost } = await import('../../../../fake-host.js');

    const host = createFakeHost();
    const inner = host.call.bind(host);
    host.call = async (method, params) => {
      await inner(method, params);
      if (method === 'workspace.list') {
        return [{ id: 'w1', name: 'w1' }];
      }
      if (method === 'session.list') {
        return [{ sessionId: 's1', workspaceId: 'w1', phase: 'idle' }];
      }
      if (method === 'summon.current') {
        return { summoned: { provider: '@fixture/roster', id: 'review' } };
      }
      if (method === 'summon.list') {
        return {
          experts: [],
          groups: [{ provider: '@fixture/roster', id: 'review', lead: 'lead', members: [] }],
        };
      }
      if (method === 'plugin.call' && params?.method === 'team.blackboard.read') {
        return {
          topics: ['收尾前的共识'],
          entries: [{ seq: 1, by: '阿岚', topic: '收尾前的共识', content: '闸门对得上', at: 7 }],
        };
      }
      return inner(method, params);
    };

    render(
      <App
        bridge={host}
        initial={{
          ...initialState(),
          route: 'transcript',
          currentSessionId: 's1',
          workspaceId: 'w1',
        }}
        transcript={dispatched()}
      />,
    );

    await waitUntil(
      () => document.querySelectorAll('[data-team-board] [data-entry-seq]').length > 0,
    );
    expect(document.querySelectorAll('[data-team-board] [data-entry-seq]')).toHaveLength(1);
  });
});

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

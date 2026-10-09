/**
 * **一位成员在一屏里只画一次**（`design.md` D10 ～ D14）。
 *
 * 用户实测原话：「应该把图 2 的信息渲染到图 1 所在的卡片内，而不是渲染两份。」
 * 图 1 是名册卡（他是谁、到哪一步、得出了什么），图 2 是同一位成员的执行段
 * （他在哪个目录、此刻在干什么）——名字两遍、运行方式两遍、状态两遍，而目录只在
 * 后者、结论只在前者。
 *
 * 这一份钉四件事：
 *
 *  1. **合并**：有落点时执行段从顶层消失，行进了那张卡；
 *  2. **降级**：没有落点时它照样在（成员的身份三帧不落盘，回放时名册卡不在场）；
 *  3. **不重复**：导轨在场时那句进度不再单独摆一遍；
 *  4. **指令原文是证据层**：默认只有一行标题，点开才是全文。
 *
 * **一个文案断言都没有**（`topos/no-presentation-assertion` 机检拦着）：读的全是
 * 结构与闭集属性。
 */
import { memberWire } from '../../../fixtures/member-wire.js';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { type TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import {
  TranscriptPane,
  type ExternalExecutionLookup,
} from '@/features/conversation/ui/transcript/AppTranscript.js';
import type { ServerFrame } from '@topos/core/protocol';
import { publishedFileFrame } from '@/../test/fixtures/file-frames';

afterEach(cleanup);

const WORK = 'wi-1391874d-6d2c';
const IDLE = { sessionId: 's', workspaceId: 'w', phase: 'idle', pendingRequests: [] } as never;
const RUNNING = {
  sessionId: 's',
  workspaceId: 'w',
  phase: 'running',
  pendingRequests: [],
} as never;

/** 团长那一轮里派活留下的三帧之一。 */
function frame(runId: string, seq: number, event: Record<string, unknown>): ServerFrame {
  return { v: 2, runId, seq, ts: seq, kind: 'event', event: memberWire(event) } as never;
}

/** 成员执行那一侧发的一条具名消息（成员与 `@` 走的是同一种帧）。 */
function said(runId: string, seq: number, id: string, text: string): ServerFrame {
  return frame(runId, seq, {
    type: '$unknown',
    unknownType: 'topos.external-agent.message',
    payload: {
      type: 'topos.external-agent.message',
      messageId: `${runId}:${id}`,
      agent: 'Claude Code',
      text,
      done: false,
      replace: false,
    },
  });
}

function feed(frames: readonly ServerFrame[]): TranscriptState {
  return frames.reduce(applyFrame, emptyTranscript());
}

function lookup(
  table: Readonly<Record<string, { project?: string; member?: string }>>,
): ExternalExecutionLookup {
  return (instructionId) => {
    const row = table[instructionId];
    return row === undefined
      ? undefined
      : {
          provider: 'claude',
          ...(row.project === undefined ? {} : { project: row.project }),
          ...(row.member === undefined ? {} : { member: row.member }),
        };
  };
}

const STARTED = {
  type: 'member.started',
  member: '复核',
  workItemId: WORK,
  expert: 'local-claude-code',
  task: '查清 PR294 的事实面貌\n\n1. 它要解决什么问题；\n2. 它改了哪些文件。',
  execution: { kind: 'local-cli', provider: 'claude' },
};

/** 派出去了，人还在跑，执行帧已经开始往回吐。 */
function dispatched(): TranscriptState {
  return feed([
    frame('leader', 1, { type: 'message.delta', channel: 'answer', text: '这件事我派人去办' }),
    frame('leader', 2, STARTED),
    said('m1', 1, 'a', '我先定位仓库'),
    said('m1', 2, 'b', '再收集事实'),
  ]);
}

function card(): Element | null {
  return document.querySelector('[data-member-roster] [data-member-name="复核"]');
}

function memberTurnsOnTop(): number {
  return document.querySelectorAll('article[data-turn-owner="member"]').length;
}

describe('成员的执行流并进名册卡', () => {
  it('有落点时顶层不再有成员段，那些行进了他自己那张卡', () => {
    render(
      <TranscriptPane
        transcript={dispatched()}
        session={RUNNING}
        externalExecution={lookup({ m1: { member: '复核', project: '/repo/nslide' } })}
      />,
    );

    expect(memberTurnsOnTop()).toBe(0);
    expect(card()?.getAttribute('data-member-turn-merged')).toBe('true');
    expect(
      card()?.querySelector('[data-member-trail-rows]')?.getAttribute('data-member-trail-rows'),
    ).toBe('2');
  });

  /** 身份四格此前在两处各画一遍。合并之后**目录也在这张卡上**——它从前只在段头有。 */
  it('目录跟着执行流一起进了这张卡', () => {
    render(
      <TranscriptPane
        transcript={dispatched()}
        session={RUNNING}
        externalExecution={lookup({ m1: { member: '复核', project: '/repo/nslide' } })}
      />,
    );

    expect(card()?.querySelector('[data-member-where]')?.getAttribute('data-member-where')).toBe(
      '/repo/nslide',
    );
  });

  /**
   * **落点不在就不许吸走**（D14）。成员的身份三帧是纯帧、不落盘，重开会话时名册卡
   * 不在场而执行帧照样回来——那时这一段退回顶层自己画，**不许消失**。
   */
  it('名册卡不在场时，执行段仍然在顶层画出来', () => {
    const replayed = feed([said('m1', 1, 'a', '我先定位仓库')]);

    render(
      <TranscriptPane
        transcript={replayed}
        session={IDLE}
        externalExecution={lookup({ m1: { member: '复核', project: '/repo/nslide' } })}
      />,
    );

    expect(memberTurnsOnTop()).toBe(1);
    expect(document.querySelector('[data-member-roster]')).toBeNull();
  });

  /** 对照组：用户亲手 `@` 出来的那一位**不从属于任何人**，一格未动。 */
  it('@ 出来的那一段不受影响', () => {
    const both = feed([
      frame('leader', 1, STARTED),
      said('x1', 1, 'a', '你好'),
      said('m1', 1, 'b', '我先定位仓库'),
    ]);

    render(
      <TranscriptPane
        transcript={both}
        session={IDLE}
        externalExecution={lookup({ x1: { project: '/ws' }, m1: { member: '复核' } })}
      />,
    );

    expect(memberTurnsOnTop()).toBe(0);
    expect(document.querySelectorAll('article[data-turn-owner="external"]')).toHaveLength(1);
  });

  /**
   * **同一件事不说两遍**：跑的时候 `preview` 是最近一句进度，而导轨已经把它说过了
   * （`rules/ux-design-principles.md` §4.1）。导轨不在场时它是唯一那句，照摆。
   */
  it('导轨在场时不再单独摆一遍进度，导轨不在场时照摆', () => {
    const withNote = applyFrame(
      dispatched(),
      frame('leader', 3, {
        type: 'member.progress',
        member: '复核',
        workItemId: WORK,
        note: '正在读 import.ts',
      }),
    );

    render(
      <TranscriptPane
        transcript={withNote}
        session={RUNNING}
        externalExecution={lookup({ m1: { member: '复核' } })}
      />,
    );
    expect(card()?.querySelector('[data-member-body]')).toBeNull();

    cleanup();
    render(<TranscriptPane transcript={withNote} session={RUNNING} />);
    expect(card()?.querySelector('[data-member-body]')).not.toBeNull();
  });

  /** 收场之后**结论与导轨并排**：一个答"它得出了什么"，一个答"它凭什么"。 */
  it('收场之后结论摆出来，导轨仍在', () => {
    const settled = applyFrame(
      dispatched(),
      frame('leader', 3, {
        type: 'member.report',
        member: '复核',
        workItemId: WORK,
        status: 'completed',
        summary: '导入侧打开了 inheritLayout，导出侧没跟着改。',
      }),
    );

    render(
      <TranscriptPane
        transcript={settled}
        session={IDLE}
        externalExecution={lookup({ m1: { member: '复核' } })}
      />,
    );

    expect(card()?.querySelector('[data-member-body]')?.textContent).toContain('inheritLayout');
    expect(card()?.querySelector('[data-member-trail-rows]')).not.toBeNull();
  });

  /**
   * **指令原文是证据层**：默认只有一行标题（`design.md` D12）。派活指令动辄几百字，
   * 实测那一段占满了整张卡；它是发给另一个进程的原始请求体，默认不占篇幅。
   */
  it('指令原文默认收起，屏幕上只有第一行；点开才是全文', () => {
    render(
      <TranscriptPane
        transcript={dispatched()}
        session={RUNNING}
        externalExecution={lookup({ m1: { member: '复核' } })}
      />,
    );
    const toggle = card()?.querySelector('[data-member-task]');

    expect(toggle?.getAttribute('data-member-task-expanded')).toBe('false');
    expect(card()?.querySelector('[data-member-assignment]')).toBeNull();
    expect(card()?.textContent ?? '').not.toContain('它改了哪些文件');

    fireEvent.click(toggle as Element);

    expect(card()?.querySelector('[data-member-assignment]')?.textContent).toContain(
      '它改了哪些文件',
    );
  });

  /**
   * **只领了活、还没交结论的那一档，卡上不许把同一段字摆两遍。**
   *
   * `member.status` 只带状态与原因、不带结论，那一刻 `preview` 仍是任务原文，而标题行
   * 已经摆着它的第一行。实测截图里跑砸那张卡正是这样：同一句话上下各一份。
   *
   * 判据落在**节点在不在**上：正文容器整个不该存在，而领的是什么活仍然说得出
   * （标题行还在）。
   */
  it('没有结论时不把任务原文当正文再摆一遍', () => {
    const stopped = applyFrame(
      dispatched(),
      frame('leader', 3, {
        type: 'member.status',
        member: '复核',
        workItemId: WORK,
        status: 'failed',
        reason: 'Codex 在第 9 步退出，退出码 1',
      }),
    );

    render(
      <TranscriptPane
        transcript={stopped}
        session={IDLE}
        externalExecution={lookup({ m1: { member: '复核' } })}
      />,
    );

    expect(card()?.querySelector('[data-member-body]')).toBeNull();
    expect(card()?.querySelector('[data-member-task]')).not.toBeNull();
    expect(card()?.querySelector('[data-member-reason]')).not.toBeNull();
  });

  /**
   * **认不出的专家标识不许上屏**（§5.1）。
   *
   * 专家表认不出时原样返回标识——那条退路本身是对的，但本机 CLI 那一档的标识长成
   * `local-claude-code` / `local-codex`，是写给模型看的内部标识。实测截图里两张卡各
   * 吐了一个。少这一格什么都没丢：脸上那枚品牌标志与右边「本机 · Codex」各说了一遍。
   */
  it('本机执行那一档不把认不出的专家标识摆出来', () => {
    render(
      <TranscriptPane
        transcript={dispatched()}
        session={RUNNING}
        externalExecution={lookup({ m1: { member: '复核' } })}
      />,
    );

    expect(card()?.textContent ?? '').not.toContain('local-claude-code');
    expect(card()?.querySelector('[data-roster-expert]')).toBeNull();
  });

  /**
   * **同一位成员被派两拨时，一段都不吸。**
   *
   * 吸附的键只有成员名，而任务表答不出"属于他领的哪一条工作项"。不设这道闸的话，
   * 两张卡会各画一遍同一条执行流、还互相串台——那正是这次改动要消灭的毛病本身
   * （独立评审实测到 `cards=2` 且两张卡的导轨是同一批行）。分不出就整体退回顶层。
   */
  it('同一位成员两张卡时退回顶层，不串台也不重复', () => {
    const twice = applyFrame(
      dispatched(),
      frame('leader', 3, { ...STARTED, workItemId: 'wi-第二拨', task: '第二拨的活' }),
    );

    render(
      <TranscriptPane
        transcript={twice}
        session={RUNNING}
        externalExecution={lookup({ m1: { member: '复核' } })}
      />,
    );

    expect(document.querySelectorAll('[data-member-name="复核"]')).toHaveLength(2);
    // 两张卡都不带导轨——宁可退回旧形态，也不能把一条流画两遍。
    expect(document.querySelectorAll('[data-member-trail-rows]')).toHaveLength(0);
    // 而那一段没有丢：它回到了顶层自己画。
    expect(memberTurnsOnTop()).toBe(1);
  });

  /**
   * **成员产出的文件不许静默消失。**
   *
   * 产物行原本由段尾那个棚子画，而成员段被摘掉之后它不再成段；导轨这一路此前又把
   * 产物行 `continue` 掉了——两条路都不画，屏幕上凭空少一批文件且没有一处报错
   * （独立评审实测）。
   */
  it('成员产出的文件画在导轨里', () => {
    const withFile = applyFrame(
      dispatched(),
      frame(
        'm1',
        3,
        publishedFileFrame({
          id: 'a-1',
          name: 'PR294-事实清单.md',
          kind: 'document',
          mediaType: 'text/markdown',
          bytes: 42,
          digest: 'sha256-a-1',
          createdAt: 1,
          labels: [],
          origin: { runId: 'm1' },
          locator: 'blob://a-1',
        }),
      ),
    );

    render(
      <TranscriptPane
        transcript={withFile}
        session={RUNNING}
        externalExecution={lookup({ m1: { member: '复核' } })}
      />,
    );

    expect(card()?.textContent ?? '').toContain('PR294-事实清单.md');
  });

  /** 屏幕上**一个工作项标识都不许有**——它是写给模型看的不透明串（§5.1）。 */
  it('合并之后屏幕上仍然没有工作项标识', () => {
    render(
      <TranscriptPane
        transcript={dispatched()}
        session={RUNNING}
        externalExecution={lookup({ m1: { member: '复核', project: '/repo/nslide' } })}
      />,
    );

    expect(document.body.textContent ?? '').not.toContain(WORK);
  });
});

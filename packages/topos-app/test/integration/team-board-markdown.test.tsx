/**
 * **黑板上的正文是 markdown，不是纯文本。**
 *
 * 成员写回来的结论、以及留在黑板上的每一条，与子代理报告、助手正文是同一种东西：
 * 带标题、列表、行内代码的正文。此前这两处直接把字符串塞进一个 `<p>`，于是屏幕上
 * 是满屏 `**核心结论**` 和裸着的反引号——而那恰恰是这张卡上唯一有信息量的部分。
 *
 * ## 为什么 mock 掉 Streamdown
 *
 * 与 `markdown-plugins.test.tsx` 同一个理由：真实的 Streamdown 在 jsdom 里渲染不出
 * 结果（插件异步加载高亮器），断言 `<strong>` 存在的用例会永远红。**先按结构测
 * 接线**：正文有没有交到 markdown 渲染器手上、交的是不是那一段。
 *
 * 这个判据挡得住真正的回归——把 `<MarkdownBody>` 换回 `<p>{text}</p>`，
 * 渲染器一次都不会被调用。
 */
import { memberWire } from '../fixtures/member-wire.js';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const seen: Record<string, unknown>[] = [];

vi.mock('streamdown', () => ({
  /*
   * `MarkdownBody` 把 Streamdown 自己那份默认 remark 表摊开再接两条自己的
   * （理由见 `MarkdownBody.tsx`）。替身也得给出这个导出，否则模块一加载就炸——
   * 它不需要是真的插件，这两条用例断的是"正文有没有交到渲染器手上"。
   */
  defaultRemarkPlugins: {},
  Streamdown: (props: Record<string, unknown>) => {
    seen.push(props);
    return <div data-fake-streamdown="true">{props.children as never}</div>;
  },
}));

const { TeamBoard } = await import('@/features/conversation/ui/activity/TeamBoard.js');
const { applyFrame, emptyTranscript } =
  await import('@/features/conversation/model/transcript/transcript-model.js');
const { emptyBoard } = await import('@/features/conversation/model/activity/team-board-data.js');

type Frame = Parameters<typeof applyFrame>[1];

function event(seq: number, body: Record<string, unknown>): Frame {
  return { v: 2, runId: 'r1', seq, ts: seq, kind: 'event', event: memberWire(body) } as never;
}

/** 交给渲染器的每一段正文。 */
function rendered(): string[] {
  return seen.map((one) => String(one.children ?? ''));
}

beforeEach(() => {
  seen.length = 0;
});

afterEach(cleanup);

const CONCLUSION = '结论写好了：**核心结论**，主题是 `agent-user-research`。';

/**
 * 一位刚派出去、还在跑的成员，外加一句进度。
 *
 * **进度那一句而不是任务原文**：任务原文自 D12 起是证据层（一行标题 + 点开的
 * `<pre>` 原文，见 `TeamMemberCard.tsx`），它是发给另一个进程的原始请求体，
 * 原样摆才对——过一道 markdown 渲染器反而会把它改写。卡上走 markdown 的是
 * **成员自己写出来的字**：跑着时是进度，收场后是结论。
 */
function running(note: string) {
  return [
    event(1, {
      type: 'member.started',
      member: '阿岚',
      workItemId: 'wi-1',
      expert: 'researcher',
      task: '把协议闸门核一遍',
    }),
    event(2, { type: 'member.progress', member: '阿岚', workItemId: 'wi-1', note }),
  ].reduce(applyFrame, emptyTranscript()).rows;
}

/** 同一位成员，已经交了结论。 */
function settled(summary: string) {
  return [
    event(1, {
      type: 'member.started',
      member: '阿岚',
      workItemId: 'wi-1',
      expert: 'researcher',
      task: '把协议闸门核一遍',
    }),
    event(2, {
      type: 'member.report',
      member: '阿岚',
      workItemId: 'wi-1',
      status: 'completed',
      summary,
    }),
  ].reduce(applyFrame, emptyTranscript()).rows;
}

describe('黑板上的正文', () => {
  it('成员的结论交给了 markdown 渲染器，原文一字不改', () => {
    render(<TeamBoard rows={settled(CONCLUSION)} board={emptyBoard()} />);

    expect(rendered()).toContain(CONCLUSION);
  });

  /**
   * **留言那一半同源，不能只修一半。** 两处此前是同一种写法，改一处漏一处的结果是
   * 名册里渲染得好好的、下面的结论账仍是满屏星号。
   *
   * 主题取一个**不属于名册里任何一位**的：成员自己那条结论此刻在他自己的卡上，
   * 留言区不再画第二遍（D13）。
   */
  it('黑板留言同样交给 markdown 渲染器', () => {
    const board = {
      ...emptyBoard(),
      entries: [{ seq: 1, at: 1, by: '阿岚', topic: '收尾前的共识', content: CONCLUSION }],
    };
    render(<TeamBoard rows={running('正在核对第三条闸门')} board={board} />);

    // 两段都过了渲染器：成员那条进度 + 留言那条。
    expect(rendered()).toContain(CONCLUSION);
    expect(rendered()).toContain('正在核对第三条闸门');
  });

  /**
   * **还在跑的那位按流式渲染。** 正一个字一个字往外吐的正文与已经定稿的不是一回事：
   * `parseIncompleteMarkdown` 决定半截的 `**` 是当粗体还是当字面星号，判错了屏幕上
   * 就会闪。收尾了的就该是 `static`。
   */
  it('live 跟着成员状态走', () => {
    render(<TeamBoard rows={running(CONCLUSION)} board={emptyBoard()} />);
    expect(seen[0]?.mode).toBe('streaming');

    cleanup();
    seen.length = 0;
    render(<TeamBoard rows={settled(CONCLUSION)} board={emptyBoard()} />);
    expect(seen[0]?.mode).not.toBe('streaming');
  });

  /**
   * **派活指令不过渲染器。** 它是发给另一个进程的原始请求体，原样摆（`<pre>`）——
   * 过一道 markdown 会把缩进、星号、反引号改写，而那正是用户要抄去复现的那份字节。
   */
  it('派活指令原样摆，不交给 markdown 渲染器', () => {
    render(<TeamBoard rows={running('正在核对')} board={emptyBoard()} />);

    expect(rendered()).not.toContain('把协议闸门核一遍');
  });
});

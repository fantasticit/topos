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
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const seen: Record<string, unknown>[] = [];

vi.mock('streamdown', () => ({
  Streamdown: (props: Record<string, unknown>) => {
    seen.push(props);
    return <div data-fake-streamdown="true">{props.children as never}</div>;
  },
}));

const { TeamBoard: OwnerTeamBoard, emptyBoard } = await import('@topos/plugin-team/ui');
const { PluginServicesProvider } = await import('@topos/plugin-subagent/ui');
const { uiMarkdown } = await import('@/ui-markdown.js');
const { applyFrame, emptyTranscript } = await import('@/transcript-model.js');
function TeamBoard(props: {
  rows: readonly import('@/transcript-model.js').GuiRow[];
  board: import('@topos/plugin-team/ui').TeamBoardData;
}) {
  const rows = props.rows.map(
    (row) => row.extensionData as import('@topos/plugin-team/ui').MemberView,
  );
  return (
    <PluginServicesProvider owner="@topos/plugin-team" services={{ markdown: uiMarkdown }}>
      <OwnerTeamBoard rows={rows} board={props.board} />
    </PluginServicesProvider>
  );
}

type Frame = Parameters<typeof applyFrame>[1];

function event(seq: number, body: Record<string, unknown>): Frame {
  return { v: 1, runId: 'r1', seq, ts: seq, kind: 'event', event: body } as never;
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

function boardWith(task: string) {
  const state = [
    event(1, {
      type: 'member.started',
      member: '阿岚',
      workItemId: 'wi-1',
      expert: 'researcher',
      task,
    }),
  ].reduce(applyFrame, emptyTranscript());
  return state.rows;
}

describe('黑板上的正文', () => {
  it('成员的结论交给了 markdown 渲染器，原文一字不改', () => {
    render(<TeamBoard rows={boardWith(CONCLUSION)} board={emptyBoard()} />);

    expect(rendered()).toContain(CONCLUSION);
  });

  /**
   * **留言那一半同源，不能只修一半。** 两处此前是同一种写法，改一处漏一处的结果是
   * 名册里渲染得好好的、下面的结论账仍是满屏星号。
   */
  it('黑板留言同样交给 markdown 渲染器', () => {
    const board = {
      ...emptyBoard(),
      entries: [{ seq: 1, at: 1, by: '阿岚', topic: 'wi-1', content: CONCLUSION }],
    };
    render(<TeamBoard rows={boardWith('随便什么任务')} board={board} />);

    // 两段都过了渲染器：成员那条 + 留言那条。
    expect(rendered().filter((one) => one === CONCLUSION)).toHaveLength(1);
    expect(rendered()).toContain('随便什么任务');
  });

  /**
   * **还在跑的那位按流式渲染。** 正一个字一个字往外吐的正文与已经定稿的不是一回事：
   * `parseIncompleteMarkdown` 决定半截的 `**` 是当粗体还是当字面星号，判错了屏幕上
   * 就会闪。收尾了的就该是 `static`。
   */
  it('live 跟着成员状态走', () => {
    render(<TeamBoard rows={boardWith(CONCLUSION)} board={emptyBoard()} />);

    // `member.started` 之后成员是 running。
    expect(seen[0]?.mode).toBe('streaming');
  });
});

/**
 * **正文没变，Markdown 就不许重新解析、重新渲染。**
 *
 * ## 用户报的现象
 *
 * 「当一个任务对话历史较多时，会严重卡顿。」
 *
 * ## 根因
 *
 * `Streamdown` 自己是 `memo` 过的，比较器按**引用**比 `shikiTheme` 与 `plugins`。
 * `MarkdownBody` 从前每次渲染都现造一个主题数组、一个插件对象，于是那道 memo 永远不命中：
 * 流式输出每来一个 delta，转录里**每一条历史回复**都整段重新解析一遍 Markdown。
 * 实测 60 轮的会话每个 delta 重渲 66ms，钉成模块常量后 9ms。
 *
 * ## 判据
 *
 * 父组件重渲而正文不变时，自定义的段落组件一次都不再被调用——那是解析结果被重新
 * 渲染的直接证据，与墙钟无关。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const paragraphRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('@topos/ui/shared/ui/MentionText.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/shared/ui/MentionText.js')>();
  return {
    ...actual,
    MentionParagraph: (props: Parameters<typeof actual.MentionParagraph>[0]) => {
      paragraphRenders.count += 1;
      return actual.MentionParagraph(props);
    },
  };
});

const { MarkdownBody } = await import('@/shared/ui/MarkdownBody.js');

afterEach(cleanup);

function harness(live: boolean) {
  let bump = (): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    bump = () => setTick((value) => value + 1);
    return (
      <div data-tick={tick}>
        <MarkdownBody text={'第一段 **粗体**\n\n第二段 `code`'} live={live} />
      </div>
    );
  }
  render(<Parent />);
  return () => act(() => bump());
}

it('定稿的正文在父组件重渲时不重新渲染', () => {
  const rerenderParent = harness(false);
  expect(paragraphRenders.count).toBeGreaterThan(0);
  paragraphRenders.count = 0;
  rerenderParent();
  rerenderParent();
  expect(paragraphRenders.count).toBe(0);
});

it('流式中的正文在父组件重渲、文本不变时同样不重新渲染', () => {
  const rerenderParent = harness(true);
  paragraphRenders.count = 0;
  rerenderParent();
  expect(paragraphRenders.count).toBe(0);
});

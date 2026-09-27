/**
 * **流式正文每来一个增量，重新解析的文本量不许随正文总长增长。**
 *
 * ## 用户报的现象
 *
 * 模型的思考流陷入「Writing. / Let me write. / Go. / OK.」循环时，页面整个卡死。
 *
 * ## 根因
 *
 * 流式中的正文每来一个增量，整段都交给 Streamdown 重新切块、重新协调。实测一段
 * 40k 字符的思考每个增量重渲 66ms（2k 字符时 6ms）；帧走 transition，渲染比增量
 * 到得慢，于是渲染不断被新增量打断重来，主线程被占满。
 *
 * ## 判据
 *
 * 追加一个增量后，重新交给 Streamdown 的字符数只有尾段那么多——与总长无关，
 * 也与墙钟无关。
 */
import { act, cleanup, render } from '@testing-library/react';
import { createElement, memo, useState, type ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const parsed = vi.hoisted(() => ({ chars: 0, renders: 0 }));

vi.mock('streamdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('streamdown')>();
  type Props = ComponentProps<typeof actual.Streamdown>;
  /*
   * **比较器照抄 Streamdown 自己那一份**（它 `dist` 里 `memo` 的第二个参数）：只有它
   * 判为"变了"、真的要重新解析的那一份才会进到这里。`controls` / `mermaid` 它不比，
   * `translations` 按 JSON 比，这里也一样。
   */
  const same = (a: Props, b: Props): boolean =>
    a.children === b.children &&
    a.className === b.className &&
    a.mode === b.mode &&
    a.isAnimating === b.isAnimating &&
    a.plugins === b.plugins &&
    a.shikiTheme === b.shikiTheme &&
    JSON.stringify(a.translations) === JSON.stringify(b.translations);
  const Recording = memo(function RecordingStreamdown(props: Props) {
    parsed.chars += typeof props.children === 'string' ? props.children.length : 0;
    parsed.renders += 1;
    return createElement(actual.Streamdown, props);
  }, same);
  return { ...actual, Streamdown: Recording };
});

const { MarkdownBody } = await import('@/shared/ui/MarkdownBody.js');
const { LIVE_SEGMENT_CHARS } = await import('@/shared/ui/markdown-live-segments.js');

afterEach(cleanup);

function longBody(length: number): string {
  let text = '';
  for (let index = 0; text.length < length; index += 1) {
    text += `第 ${String(index)} 段，说点不一样的话。\n\n`;
  }
  return text;
}

function liveHarness(initial: string) {
  let setText = (_: string): void => undefined;
  function Parent() {
    const [text, set] = useState(initial);
    setText = set;
    return <MarkdownBody text={text} live />;
  }
  render(<Parent />);
  return (next: string) => act(() => setText(next));
}

it('流式中追加一个增量，重新解析的只有尾段', () => {
  const body = longBody(40_000);
  const update = liveHarness(body);
  parsed.chars = 0;

  update(`${body}追加`);

  expect(parsed.chars).toBeGreaterThan(0);
  expect(parsed.chars).toBeLessThanOrEqual(LIVE_SEGMENT_CHARS * 2);
});

it('定稿的正文仍是一整份交给 Streamdown，不分段', () => {
  const body = longBody(10_000);
  parsed.chars = 0;
  parsed.renders = 0;
  render(<MarkdownBody text={body} live={false} />);
  expect(parsed.renders).toBe(1);
  expect(parsed.chars).toBe(body.length);
});

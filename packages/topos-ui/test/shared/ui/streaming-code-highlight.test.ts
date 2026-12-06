import type { CodeHighlighterPlugin, HighlightOptions, HighlightResult } from '@streamdown/code';
import { describe, expect, it, vi } from 'vitest';

import { createStreamingCodePlugins } from '@/shared/ui/streaming-code-highlight.js';

/*
 * 守的不变量：流式代码块当帧总拿到完整的当前代码（字符不因等高亮而迟到），已上色的行
 * 不退回无色，过期回调不把屏幕退回旧内容；真正的高亮按完整行触发，不是每个字符一次。
 */
const THEMES = ['github-light', 'github-dark'] as HighlightOptions['themes'];

function colored(code: string): HighlightResult {
  return {
    bg: '#fff',
    fg: '#000',
    tokens: code.split('\n').map((content) => [{ content, color: '#c00', offset: 0 }]),
  };
}

/** 假的异步高亮：第一次见到的代码答 `null`，`flush` 时回调；见过的当帧就答。 */
function fakeInner() {
  const cache = new Map<string, HighlightResult>();
  const pending: Array<() => void> = [];
  const highlight = vi.fn(
    (options: HighlightOptions, callback?: (result: HighlightResult) => void) => {
      const hit = cache.get(options.code);
      if (hit !== undefined) {
        return hit;
      }
      pending.push(() => {
        const result = colored(options.code);
        cache.set(options.code, result);
        callback?.(result);
      });
      return null;
    },
  );
  const plugin = {
    name: 'shiki',
    type: 'code-highlighter',
    supportsLanguage: () => true,
    getSupportedLanguages: () => [],
    getThemes: () => THEMES,
    highlight,
  } as unknown as CodeHighlighterPlugin;
  return {
    plugin,
    highlight,
    flush: () => pending.splice(0).forEach((run) => run()),
  };
}

const textOf = (result: HighlightResult | null) =>
  result?.tokens.map((line) => line.map((token) => token.content).join('')).join('\n');
const colorsOf = (result: HighlightResult | null) =>
  result?.tokens.map((line) => line[0]?.color ?? '');
const ask = (plugin: CodeHighlighterPlugin, code: string, callback?: () => void) =>
  plugin.highlight({ code, language: 'ts', themes: THEMES } as HighlightOptions, callback);

describe('流式代码高亮', () => {
  it('逐字符流式时，当帧结果总是完整的当前代码；真正的高亮按完整行触发', () => {
    const inner = fakeInner();
    const { live } = createStreamingCodePlugins(inner.plugin);
    const source = 'const a = 1;\nconst b = 2;\nconst c';
    for (let end = 1; end <= source.length; end += 1) {
      const code = source.slice(0, end);
      expect(textOf(ask(live, code))).toBe(code);
      inner.flush();
    }
    const requested = new Set(inner.highlight.mock.calls.map(([options]) => options.code));
    expect([...requested]).toEqual(['const a = 1;', 'const a = 1;\nconst b = 2;']);
  });

  it('上过色的行在后续字符到来时保持颜色，正在写的那一行按纯文本', () => {
    const inner = fakeInner();
    const { live } = createStreamingCodePlugins(inner.plugin);
    ask(live, 'const a = 1;\nc');
    inner.flush();
    const next = ask(live, 'const a = 1;\nco');
    expect(textOf(next)).toBe('const a = 1;\nco');
    expect(colorsOf(next)).toEqual(['#c00', 'inherit']);
  });

  it('被更长代码接替的那一份，回调不再送达代码块', () => {
    const inner = fakeInner();
    const { live } = createStreamingCodePlugins(inner.plugin);
    const stale = vi.fn();
    const fresh = vi.fn();
    ask(live, 'a\nb', stale);
    ask(live, 'a\nbc\nd', fresh);
    inner.flush();
    expect(stale).not.toHaveBeenCalled();
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('定稿时插件当帧答不出，先用流式时记住的颜色顶上，不退回无色', () => {
    const inner = fakeInner();
    const { live, settled } = createStreamingCodePlugins(inner.plugin);
    ask(live, 'const a = 1;\nconst b');
    inner.flush();
    const done = vi.fn();
    const first = ask(settled, 'const a = 1;\nconst b = 2;', done);
    expect(colorsOf(first)).toEqual(['#c00', 'inherit']);
    expect(textOf(first)).toBe('const a = 1;\nconst b = 2;');
    inner.flush();
    expect(done).toHaveBeenCalledTimes(1);
  });
});

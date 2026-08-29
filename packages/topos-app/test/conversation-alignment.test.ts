/**
 * 对话区有两条不同的水平基线：输入框外框、输入框内文字。
 *
 * 正文若跟外框走，会比输入文字左移；动作图标若另写一份固定缩进，又会与正文里的
 * 行内图标漂开。这条用例守的是“同一语义基线只取同一个 token”，不钉具体像素。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const source = (name: string): string =>
  readFileSync(path.join(import.meta.dirname, '..', 'src', name), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  );

function rule(css: string, selector: string): string {
  const at = css.indexOf(selector);
  const start = css.indexOf('{', at);
  return css.slice(start + 1, css.indexOf('}', start));
}

describe('对话正文与身份标识共用水平基线', () => {
  it('正文与动作行都引用助手内容基线，输入框仍引用会话外框基线', () => {
    const transcript = source('app-transcript.module.css');
    const composer = source('app-composer.module.css');

    expect(rule(transcript, '.body')).toContain('var(--assistant-content-inset');
    expect(rule(transcript, '.actions')).toContain('var(--assistant-content-inset');
    expect(rule(composer, '.transcript')).toContain('var(--conversation-content-inset');
  });
});

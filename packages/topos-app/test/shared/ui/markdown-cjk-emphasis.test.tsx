import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { MarkdownBody } from '@/shared/ui/MarkdownBody.js';

afterEach(cleanup);

const MIXED_EMPHASIS = '**中文：**甲*重要：*乙。';

it.each([
  ['', ''],
  [' ', ''],
  ['\u3000 ', '\u3000'],
  ['\n ', ''],
])('中文混合强调在流式与定稿中一致（末尾 %j）', (suffix, visibleSuffix) => {
  const text = MIXED_EMPHASIS + suffix;
  const visibleText = `中文：甲重要：乙。${visibleSuffix}`;
  const { container, rerender } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('strong, [data-streamdown="strong"]')?.textContent).toBe('中文：');
  expect(container.querySelector('em')?.textContent).toBe('重要：');
  expect(container.textContent).toBe(visibleText);

  rerender(<MarkdownBody text={text} live={false} />);
  expect(container.textContent).toBe(visibleText);
});

it('流式期间仍预览未闭合的斜体', () => {
  const { container } = render(<MarkdownBody text="*重点：*甲 *继续" live />);

  expect([...container.querySelectorAll('em')].map((part) => part.textContent)).toEqual([
    '重点：',
    '继续',
  ]);
});

it('流式强调补全不损坏同一段后面的闭合代码围栏', () => {
  const text = [MIXED_EMPHASIS, '', '```text', '代码*', '```'].join('\n');
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe('代码*');
});

it.each(['*代码', '**代码', '***代码'])('波浪号围栏在流式和定稿中保留原样 %j', (code) => {
  const text = [MIXED_EMPHASIS, '', '~~~text', code, '~~~'].join('\n');
  const { container, rerender } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe(code);

  rerender(<MarkdownBody text={text} live={false} />);
  expect(container.querySelector('pre code')?.textContent).toBe(code);
});

it('独立波浪号围栏补全前后的代码与闭合标记分开', () => {
  const text = ['~~~text', '***代码'].join('\n');
  const { container, rerender } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe('***代码');

  rerender(<MarkdownBody text={`${text}\n~~~`} live />);
  expect(container.querySelector('pre code')?.textContent).toBe('***代码');
});

it('结束波浪号围栏后，代码内的星号不触发正文补全', () => {
  const text = ['~~~text', '***代码', '~~~', '', '正常正文'].join('\n');
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe('***代码');
  expect(container.querySelector('p')?.textContent).toBe('正常正文');
});

it('保留引用内带语言标记的波浪号代码和更长的闭合围栏', () => {
  const text = ['> ~~~~text', '> **代码', '> ~~~~~'].join('\n');
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('blockquote pre code')?.textContent).toBe('**代码');
});

it.each([
  ['*代码', '*继续', 'em'],
  ['**代码', '**继续', 'strong, [data-streamdown="strong"]'],
  [
    '***代码',
    '***继续',
    'em strong, strong em, em [data-streamdown="strong"], [data-streamdown="strong"] em',
  ],
  ['*代码', '~~继续', 'del'],
])('波浪号围栏中 %j 的字面星号不干扰后续预览', (code, unfinished, tag) => {
  const text = ['~~~text', code, '~~~', '', unfinished].join('\n');
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe(code);
  expect(container.querySelector(tag)?.textContent).toBe('继续');
});

it.each(['', '\n~~~'])('波浪号围栏中的星号和波浪号在流式中保持原样（末尾 %j）', (ending) => {
  const code = '甲~乙 *代码';
  const { container } = render(<MarkdownBody text={`~~~text\n${code}${ending}`} live />);

  expect(container.querySelector('pre code')?.textContent).toBe(code);
});

it('后续链接提前补全时仍还原代码，保留源文中的同类字符', () => {
  const code = '\uE000\uE001 ***甲~乙';
  const text = ['~~~text', code, '~~~', '', '[继续'].join('\n');
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe(code);
});

it.each(['', '\n~~~', '\n~~~\n\n*继续'])('围栏里的左方括号保持字面含义（末尾 %j）', (ending) => {
  const code = 'const prefix = "[a~b, *args";';
  const { container } = render(<MarkdownBody text={`~~~text\n${code}${ending}`} live />);

  expect(container.querySelector('pre code')?.textContent).toBe(code);
  expect(container.textContent).not.toContain('streamdown:incomplete-link');
});

it('围栏里的链接和行内标记不干扰后续正文强调', () => {
  const code = 'const prefix = "[a~b, *args `<element _token $$value";';
  const text = ['~~~text', code, '~~~', '', '*继续'].join('\n');
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe(code);
  expect(container.querySelector('p em')?.textContent).toBe('继续');
});

it.each(['1.', '2)', '+', '-', '*'])('保留代码里的比较运算符和前缀 %j', (prefix) => {
  const code = `${prefix} >2`;
  const text = ['~~~text', code, '~~~', '', '*继续'].join('\n');
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.querySelector('pre code')?.textContent).toBe(code);
  expect(container.querySelector('p em')?.textContent).toBe('继续');
});

it('保留转义星号、行内代码和使用常规边界的下划线强调', () => {
  const text = '\\*原文 `*代码*` _斜体_';
  const { container } = render(<MarkdownBody text={text} live />);

  expect(container.textContent).toBe('*原文 *代码* 斜体');
  expect(container.querySelector('code')?.textContent).toBe('*代码*');
  expect(container.querySelector('em')?.textContent).toBe('斜体');
});

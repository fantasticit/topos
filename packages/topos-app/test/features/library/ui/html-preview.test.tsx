import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { HtmlPreview, intrinsicDocumentWidth } from '@/features/library/ui/HtmlPreview.js';

it('HTML适宽测量包含根节点没有报告出来的嵌套固定画布', () => {
  const document = new DOMParser().parseFromString(
    '<body><main class="wrap"><figure class="slide"></figure></main></body>',
    'text/html',
  );
  const slide = document.querySelector<HTMLElement>('.slide')!;
  for (const element of [document.documentElement, document.body]) {
    Object.defineProperty(element, 'scrollWidth', { configurable: true, value: 620 });
  }
  Object.defineProperty(slide, 'offsetWidth', { configurable: true, value: 1280 });
  Object.defineProperty(slide, 'scrollWidth', { configurable: true, value: 1280 });

  expect(intrinsicDocumentWidth(document)).toBe(1280);
});

it('HTML预览为带固有宽高的canvas注入预览尺寸，并保留适应宽度控件', () => {
  render(
    <HtmlPreview
      content={'<html><head></head><body><canvas width="480" height="480"></canvas></body></html>'}
    />,
  );
  const frame = screen.getByTitle('HTML 预览');
  expect(frame.getAttribute('srcdoc')).toContain('width:480px;height:480px');
  expect(frame.getAttribute('srcdoc')).toContain('width:max-content');
  expect(frame.getAttribute('srcdoc')).not.toContain('overflow-x:hidden');
  expect(screen.getByRole('radio', { name: '适应宽度' })).toBeDefined();
});

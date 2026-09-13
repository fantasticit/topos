import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { HtmlPreview } from '@/features/library/ui/HtmlPreview.js';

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

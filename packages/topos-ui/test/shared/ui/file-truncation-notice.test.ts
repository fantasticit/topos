import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { FileTruncationNotice } from '@/shared/ui/FileTruncationNotice';
import { FilePageTitleProvider } from '@/shared/ui/file-page-title';

function html(omitted: number, title?: string): string {
  const notice = createElement(FileTruncationNotice, { shown: 200, omitted, surface: 'page' });
  return renderToStaticMarkup(createElement(FilePageTitleProvider, { title, children: notice }));
}

describe('FileTruncationNotice', () => {
  it('没有少显示时整块不出现', () => {
    expect(html(0)).toBe('');
  });

  it('omitted 由 0 变为非 0 时正常渲染，且带出被省略的件数', () => {
    expect(html(0)).toBe('');
    expect(html(3, '文件')).toContain('data-file-truncated="3"');
  });

  it('没有页面标题时仍然渲染（降级为不含指引的句子）', () => {
    expect(html(5)).toContain('data-file-truncated="5"');
  });
});

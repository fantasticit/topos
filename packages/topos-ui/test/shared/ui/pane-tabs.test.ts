import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { PaneTabs } from '@/shared/ui/PaneTabs.js';

it('独立页面的页签经统一容器呈现且分隔线由导航样式绘制', () => {
  const html = renderToStaticMarkup(
    createElement(PaneTabs, {
      items: [{ key: 'one', label: '第一页', children: createElement('p', null, '内容') }],
    }),
  );
  expect(html).toContain('data-pane-tabs="true"');
  expect(html).toContain('role="tablist"');
  expect(html).not.toContain('role="separator"');
});

it('页面可显式取消整行分隔线', () => {
  const defaultTabs = renderToStaticMarkup(createElement(PaneTabs));
  const undividedTabs = renderToStaticMarkup(createElement(PaneTabs, { showDivider: false }));
  expect(defaultTabs).toContain('data-pane-divider="true"');
  expect(undividedTabs).toContain('data-pane-divider="false"');
});

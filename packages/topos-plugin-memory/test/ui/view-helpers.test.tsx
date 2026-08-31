import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { EmptyState } from '@/ui/EmptyState.js';
import { memorySourceLabelOf, memoryTagsOf } from '@/ui/memory-center-view.js';
afterEach(cleanup);
it('空态允许调用方自带操作和图标，没有说明时不造空段落', () => {
  const view = render(
    <EmptyState title="empty" action={<a href="#create" data-action />} icon={<svg data-icon />} />,
  );
  expect(view.container.querySelector('[data-action]')).not.toBeNull();
  expect(view.container.querySelector('[data-icon]')).not.toBeNull();
  expect(view.container.querySelector('p')).toBeNull();
});
it('三类来源可区分，标签只去重裁白而不丢中文标点后的词', () => {
  expect(
    new Set(
      ['model', 'user', 'organizer'].map((source) =>
        memorySourceLabelOf(source as 'model' | 'user' | 'organizer'),
      ),
    ).size,
  ).toBe(3);
  expect(memoryTagsOf('a， b、a, , c ')).toEqual(['a', 'b', 'c']);
});

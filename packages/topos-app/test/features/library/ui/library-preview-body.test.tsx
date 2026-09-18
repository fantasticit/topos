/**
 * **认不出来的那一档必须说得出话。**
 *
 * 从前 `degraded` 这一档画的是一个裸 `<Empty />`——屏幕上一句「暂无数据」，而这四个字
 * 在这里是错的：资料是有的（下载按钮就挂在同一张面板的标题栏上），只是画不出来。用户
 * 读完它既不知道发生了什么，也不知道下一步该做什么，于是「打不开」与「不支持」在他眼里
 * 是同一件事。
 *
 * **判的是结构不是措辞**（`topos/no-presentation-assertion`）：这一档得说出「这是什么
 * 格式」与「下一步做什么」两段，措辞怎么改都不该让用例转红。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { LibraryPreviewBody } from '@/features/library/ui/LibraryPreviewBody.js';

afterEach(cleanup);

function degraded(name: string, mediaType: string): Element | null {
  const view = render(
    <LibraryPreviewBody item={{ mediaType, bytes: btoa('PK'), name }} mode="degraded" />,
  );
  return view.container.querySelector('[data-preview-degraded="true"]');
}

it('认得出后缀时说出它是什么格式，并给出下一步', () => {
  const node = degraded('out/build.zip', 'application/zip');
  expect(node?.getAttribute('data-preview-unsupported-format')).toBe('zip');
  expect(node?.querySelector('[data-preview-next-step="true"]')).not.toBeNull();
});

it('连后缀都没有时不编一个格式出来，但下一步照样要有', () => {
  const node = degraded('out/payload', 'application/octet-stream');
  expect(node?.getAttribute('data-preview-unsupported-format')).toBeNull();
  expect(node?.querySelector('[data-preview-next-step="true"]')).not.toBeNull();
});

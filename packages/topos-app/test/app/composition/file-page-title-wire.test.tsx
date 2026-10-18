/**
 * **Wire：文件页标题从目录经 `AppProviders` 交到消费方。**
 *
 * 缺了根组件这一接线，每一处指路文案都会静默降级成不含指引的句子，单测各自包一层
 * provider 的夹具看不出来。
 */
import { cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { AppProviders } from '@/app/composition/AppProviders.js';
import { initialState } from '@/app/composition/app-state.js';
import { useWorkspaceAppearance } from '@/app/composition/use-workspace-appearance.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { FileTruncationNotice } from '@/shared/ui/FileTruncationNotice.js';

afterEach(cleanup);

const SENTINEL = '哨兵页标题-91c2';

const ROW = {
  id: '@fixture/files',
  version: '1.0.0',
  digest: 'sha256:fixture',
  source: 'bundled',
  state: 'active',
  capability: { title: 'f', description: 'f', icon: null },
  controls: ['files.list', 'files.read'],
  surfaces: [
    {
      id: 'files-page',
      title: SENTINEL,
      icon: 'books',
      slot: 'route',
      layout: 'page',
      lifecycle: 'runtime',
    },
  ],
  fileSources: [
    { id: 'files', title: '文件', list: 'files.list', read: 'files.read', surface: 'files-page' },
  ],
};

function textWith(pluginCatalog: ReturnType<typeof pluginCatalogRowsOf>): string {
  const { result } = renderHook(() => useWorkspaceAppearance(initialState()));
  const { container } = render(
    <AppProviders
      scheme="light"
      typeSize={14}
      wallpaper={false}
      surface={result.current.surface}
      bridge={undefined}
      workspaceService={undefined}
      avatars={new Map<string, never>()}
      pluginCatalog={pluginCatalog}
    >
      <FileTruncationNotice shown={3} omitted={2} surface="transcript" />
    </AppProviders>,
  );
  return container.textContent ?? '';
}

it('目录声明了文件来源的页面：消费方读得到它的标题', () => {
  expect(textWith(pluginCatalogRowsOf([ROW]))).toContain(SENTINEL);
});

it('目录里没有这一页：消费方的文案不含任何页面名', () => {
  expect(textWith(pluginCatalogRowsOf([{ ...ROW, fileSources: [] }]))).not.toContain(SENTINEL);
});

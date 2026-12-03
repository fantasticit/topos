import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/plugin-catalog.js';
import { PluginCollectionPage } from '@/features/capabilities/ui/PluginCollectionPage.js';

afterEach(cleanup);

const raw = {
  id: '@fixture/extension',
  version: '1',
  digest: 'd',
  source: 'bundled',
  state: 'active',
  capability: { title: '扩展', description: '示例' },
};

function page(
  catalog: ReturnType<typeof pluginCatalogRowsOf>,
  call: (method: string) => Promise<unknown>,
) {
  return (
    <PluginCollectionPage
      bridge={{ call }}
      catalog={catalog}
      capabilities={[]}
      onConfigure={undefined}
      onSetEnabled={undefined}
      read={undefined}
      onRetryCommands={undefined}
      rejections={new Map()}
      orphans={[]}
    />
  );
}

it('已有行时目录回读期间列表不被加载占位替换，滚动位置得以保留', async () => {
  let release: ((value: unknown) => void) | undefined;
  let reads = 0;
  const call = vi.fn(async (method: string) => {
    if (method !== 'plugin.list') {
      return [];
    }
    reads += 1;
    // 第一次读取立即返回；之后的回读挂起，模拟启停后目录尚未回来的那段时间。
    return reads === 1 ? [raw] : new Promise((resolve) => (release = resolve));
  });
  const view = render(page(pluginCatalogRowsOf([raw]), call));
  const row = '[data-catalog-plugin="@fixture/extension"]';
  await waitFor(() => expect(view.container.querySelector(row)).not.toBeNull());
  // 启停后上游目录换代：新数组触发整页回读。
  view.rerender(page(pluginCatalogRowsOf([{ ...raw, state: 'disabled' }]), call));
  await waitFor(() => expect(reads).toBe(2));
  expect(view.container.querySelector(row)).not.toBeNull();
  release?.([{ ...raw, state: 'disabled' }]);
  await waitFor(() => expect(view.container.querySelector(row)).not.toBeNull());
});

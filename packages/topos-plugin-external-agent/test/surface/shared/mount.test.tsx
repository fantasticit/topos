import { cleanup, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ connect: vi.fn() }));

vi.mock('@topos/plugin-ui-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@topos/plugin-ui-api')>()),
  connectPluginSurface: mocks.connect,
}));

import { mountSurface } from '@/surface/shared/mount.js';
import { fakeClient } from '@test/surface/support/fake-client.js';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

it('连接建立后并发预取页面数据，不等待外观请求结束', async () => {
  let resolveAppearance!: (value: unknown) => void;
  const appearance = new Promise((resolve) => {
    resolveAppearance = resolve;
  });
  const { client } = fakeClient({
    platform: {
      'appearance.tokens': () => appearance,
    },
  });
  mocks.connect.mockResolvedValue(client);
  document.body.innerHTML = '<div id="root"></div>';
  const preload = vi.fn(async () => 'catalog');

  const mounted = mountSurface<string>(
    'agent-runtimes',
    (_client, _appearance, _root, prepared) => (
      <div data-mounted="true">{awaitedValue(prepared)}</div>
    ),
    preload,
  );

  await vi.waitFor(() => expect(preload).toHaveBeenCalledOnce());
  expect(screen.queryByText('catalog')).toBeNull();
  resolveAppearance({ appearance: { scheme: 'light' } });
  await mounted;
  expect(await screen.findByText('catalog')).toBeTruthy();
});

function awaitedValue(value: Promise<string> | undefined): string {
  return value === undefined ? '' : 'catalog';
}

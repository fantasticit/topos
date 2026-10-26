// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { mountWikiSurface } from '@/surface/standalone.js';

const root = vi.hoisted(() => ({ render: vi.fn(), unmount: vi.fn() }));

vi.mock('react-dom/client', () => ({ createRoot: () => root }));

it('初始读取失败时释放已经创建的页面根节点', async () => {
  root.render.mockClear();
  root.unmount.mockClear();
  const client = {
    call: vi.fn(async (method: string) => {
      if (method === 'workspace.list') {
        throw new Error('页面已切换');
      }
      return { appearance: { scheme: 'light' } };
    }),
  } as unknown as PluginSurfaceClient;

  await expect(mountWikiSurface(document.createElement('div'), client)).rejects.toThrow(
    '页面已切换',
  );
  expect(root.unmount).toHaveBeenCalledOnce();
  expect(root.render).not.toHaveBeenCalled();
});

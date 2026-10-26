// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { mountSkillSurface } from '@/surface/standalone.js';

const root = vi.hoisted(() => ({ render: vi.fn(), unmount: vi.fn() }));
vi.mock('react-dom/client', () => ({ createRoot: () => root }));

it('首次读取取消时释放页面根节点', async () => {
  root.unmount.mockClear();
  const client = {
    call: vi.fn(async (method: string) => {
      if (method === 'workspace.list') {
        throw new Error('页面已切换');
      }
      return { appearance: { scheme: 'light' } };
    }),
  } as unknown as PluginSurfaceClient;

  await expect(mountSkillSurface(document.createElement('div'), client)).rejects.toThrow(
    '页面已切换',
  );
  expect(root.unmount).toHaveBeenCalledOnce();
});

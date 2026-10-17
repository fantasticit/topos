import { act, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { mountLibrarySurface, type LibrarySurfaceClient } from '@/surface/library-surface.js';

it('宿主切换外观时更新隔离界面主题而不卸载当前页面', async () => {
  let scheme: 'light' | 'dark' = 'light';
  let notify: (() => void) | undefined;
  const calls: string[] = [];
  const client = {
    async call(method: string) {
      calls.push(method);
      if (method === 'appearance.tokens') {
        return { appearance: { scheme } };
      }
      if (method === 'workspace.list') {
        return { currentWorkspaceId: '', workspaces: [] };
      }
      return { conversations: [] };
    },
    async callControl() {
      return { items: [] };
    },
    subscribe: () => () => undefined,
    onAppearance(listener: () => void) {
      notify = listener;
      return () => {
        notify = undefined;
      };
    },
    close: vi.fn(),
  } as unknown as LibrarySurfaceClient;
  const mountPoint = document.createElement('div');
  document.body.append(mountPoint);
  const unmount = await mountLibrarySurface(mountPoint, async () => client);
  await waitFor(() => expect(mountPoint.querySelector('button')).not.toBeNull());
  const firstButton = mountPoint.querySelector('button');
  scheme = 'dark';
  await act(async () => notify?.());
  await waitFor(() => expect(document.documentElement.dataset['scheme']).toBe('dark'));
  expect(mountPoint.querySelector('button')).toBe(firstButton);
  expect(calls.filter((one) => one === 'appearance.tokens')).toHaveLength(2);
  unmount();
  expect(notify).toBeUndefined();
  mountPoint.remove();
});

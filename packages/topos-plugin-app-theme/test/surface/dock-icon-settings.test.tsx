// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DockIconSettings } from '@/surface/DockIconSettings.js';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root;
let container: HTMLDivElement;
afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
});
it('从公开外观桥读取并应用发行资产，失败不自动重试', async () => {
  const call = vi.fn(async (method: string) => {
    if (method === 'appearance.selectDockIcon') {
      throw new Error('系统拒绝');
    }
    return {
      supported: true,
      effectiveAssetId: 'default',
      choices: ['default'],
      additionalAssetsAvailable: false,
    };
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<DockIconSettings call={call} />));
  const button = container.querySelector('button')!;
  expect(button.disabled).toBe(false);
  await act(async () => button.click());
  expect(call).toHaveBeenCalledWith('appearance.selectDockIcon', { assetId: 'default' });
  expect(call.mock.calls.filter(([method]) => method === 'appearance.selectDockIcon')).toHaveLength(
    1,
  );
  expect(button.disabled).toBe(false);
});
it('非桌面或不支持的平台不允许调用图标写入', async () => {
  const call = vi.fn(async () => ({
    supported: false,
    effectiveAssetId: '',
    choices: [],
    additionalAssetsAvailable: false,
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<DockIconSettings call={call} />));
  expect(container.querySelector('button')).toBeNull();
  expect(call).toHaveBeenCalledOnce();
});

it('选择发行变体后重新读取确认状态，失败保留原选择', async () => {
  let selected = 'default';
  const call = vi.fn(async (method: string, input?: Readonly<Record<string, unknown>>) => {
    if (method === 'appearance.selectDockIcon') {
      if (input?.assetId === 'dark') {
        throw new Error('系统拒绝');
      }
      selected = String(input?.assetId);
      return undefined;
    }
    return {
      supported: true,
      effectiveAssetId: selected,
      choices: ['default', 'portrait', 'dark'],
      additionalAssetsAvailable: true,
    };
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<DockIconSettings call={call} />));
  const variant = container.querySelector<HTMLButtonElement>('[data-icon-choice="portrait"]');
  expect(variant).not.toBeNull();
  await act(async () => variant!.click());
  expect(call).toHaveBeenCalledWith('appearance.selectDockIcon', { assetId: 'portrait' });
  expect(variant!.getAttribute('aria-checked')).toBe('true');
  expect(
    container.querySelector('[data-icon-choice="default"]')?.getAttribute('aria-checked'),
  ).toBe('false');
  await act(async () =>
    container.querySelector<HTMLButtonElement>('[data-icon-choice="dark"]')!.click(),
  );
  expect(variant!.getAttribute('aria-checked')).toBe('true');
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
});

// @vitest-environment jsdom
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { connectPluginSurface } from '@topos/plugin-ui-api';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { mountAutomationSurface } from '@/surface/standalone.js';

vi.mock('@topos/plugin-ui-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@topos/plugin-ui-api')>()),
  connectPluginSurface: vi.fn(),
}));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['scheme'];
  document.documentElement.style.removeProperty('color-scheme');
});

it('嵌入式定时任务页在首帧前读取平台明暗档', async () => {
  const call = vi.fn(async (method: string) =>
    method === 'appearance.tokens' ? { appearance: { scheme: 'dark' } } : {},
  );
  const client = {
    call,
    callControl: vi.fn(async () => ({ tasks: [], scheduler: {} })),
    subscribe: vi.fn(() => () => undefined),
    report: vi.fn(async () => undefined),
    onInstances: vi.fn(() => () => undefined),
    close: vi.fn(),
  } satisfies PluginSurfaceClient;

  const dispose = await mountAutomationSurface(document.createElement('div'), client);
  expect(call).toHaveBeenCalledWith('appearance.tokens');
  await act(async () => undefined);
  dispose();
});

it('嵌入式页面使用已知宿主明暗档，不等待悬挂的外观请求', async () => {
  document.documentElement.dataset['scheme'] = 'dark';
  const call = vi.fn(async (method: string) =>
    method === 'appearance.tokens' ? new Promise<never>(() => undefined) : {},
  );
  const client = {
    call,
    callControl: vi.fn(async () => ({ tasks: [], scheduler: {} })),
    subscribe: vi.fn(() => () => undefined),
    report: vi.fn(async () => undefined),
    onInstances: vi.fn(() => () => undefined),
    close: vi.fn(),
  } satisfies PluginSurfaceClient;
  const element = document.createElement('div');
  const dispose = await mountAutomationSurface(element, client);
  expect(element.querySelector('.ant-tabs')).not.toBeNull();
  expect(call).not.toHaveBeenCalledWith('appearance.tokens');
  dispose();
});

it('独立 iframe 在外观返回前不绘制页签，首帧根元素与平台明暗档一致', async () => {
  let finishAppearance!: (value: unknown) => void;
  const appearance = new Promise<unknown>((resolve) => {
    finishAppearance = resolve;
  });
  const call = vi.fn(async (method: string) => (method === 'appearance.tokens' ? appearance : {}));
  const client = {
    call,
    callControl: vi.fn(async () => ({ tasks: [], scheduler: {} })),
    subscribe: vi.fn(() => () => undefined),
    report: vi.fn(async () => undefined),
    onInstances: vi.fn(() => () => undefined),
    close: vi.fn(),
  } satisfies PluginSurfaceClient;
  vi.mocked(connectPluginSurface).mockResolvedValue(client);
  const element = document.createElement('div');
  const mounting = mountAutomationSurface(element);

  await waitFor(() => expect(call).toHaveBeenCalledWith('appearance.tokens'));
  expect(element.querySelector('.ant-tabs')).toBeNull();
  finishAppearance({ appearance: { scheme: 'dark' } });
  const dispose = await mounting;
  expect(document.documentElement.dataset['scheme']).toBe('dark');
  expect(document.documentElement.style.colorScheme).toBe('dark');
  expect(element.querySelector('.ant-tabs')).not.toBeNull();
  dispose();
  expect(client.close).toHaveBeenCalledOnce();
});

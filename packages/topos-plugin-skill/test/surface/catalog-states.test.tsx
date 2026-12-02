// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SkillCatalogPage } from '@/surface/SkillCatalogPage.js';

afterEach(cleanup);
class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', Observer);
const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computed(element);
Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn(() => ({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })),
});
const item = {
  name: 'guide',
  displayName: '方法',
  resource: { kind: 'local', origin: 'user', name: 'guide' },
};
function view(callControl: ReturnType<typeof vi.fn>) {
  return render(
    <SkillCatalogPage
      client={
        {
          callControl: (method: string, params: Record<string, unknown>) => {
            if (method === 'skill.hub.sources') {
              return Promise.resolve({ revision: 0, sources: [], secretsAvailable: false });
            }
            if (method === 'skill.hub.installed') {
              return Promise.resolve({ items: [] });
            }
            return callControl(method, params);
          },
          call: vi.fn().mockResolvedValue({ targets: {} }),
        } as unknown as PluginSurfaceClient
      }
      listing={{ currentWorkspaceId: 'w1', workspaces: [{ id: 'w1', name: '工作区' }] }}
    />,
  );
}
it('公开目录的迟到响应不能覆盖本地页签', async () => {
  let resolveOld!: (value: unknown) => void;
  const old = new Promise((resolve) => {
    resolveOld = resolve;
  });
  const mock = vi.fn(async (method: string) =>
    method === 'skill.catalog.list' ? await old : { status: 'ready', items: [item] },
  );
  const page = view(mock);
  fireEvent.click(screen.getByRole('tab', { name: '本地技能' }));
  await waitFor(() =>
    expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(1),
  );
  await act(async () => {
    resolveOld({ status: 'ready', items: [] });
    await old;
  });
  expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(1);
});
it('远程范围保持未连接，不回退本地列表', async () => {
  const mock = vi.fn(async (_method: string, params: Record<string, unknown>) =>
    params.scope === 'remote'
      ? { status: 'unconnected', items: [] }
      : { status: 'ready', items: [item] },
  );
  const page = view(mock);
  await waitFor(() =>
    expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(1),
  );
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '范围' }));
  fireEvent.click(
    await screen.findByText('远程设备', { selector: '.ant-select-item-option-content' }),
  );
  await waitFor(() =>
    expect(mock).toHaveBeenCalledWith('skill.catalog.list', {
      scope: 'remote',
      workspaceId: 'w1',
    }),
  );
  expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(0);
  expect(mock.mock.calls.some(([method]) => method === 'skill.local.list')).toBe(false);
});

it('可见搜索实际筛选，清空后恢复结果且保留搜索入口', async () => {
  const mock = vi.fn(async () => ({ status: 'ready', items: [item] }));
  const page = view(mock);
  const search = page.getByRole('searchbox');
  await waitFor(() =>
    expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(1),
  );
  fireEvent.change(search, { target: { value: 'unmatched' } });
  expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(0);
  fireEvent.change(search, { target: { value: '' } });
  expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(1);
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(page.getByRole('searchbox')).toBe(search);
  expect(page.getAllByRole('combobox', { name: '范围' })).toHaveLength(1);
});

it('技能模块可切换本地与公开目录并打开真实来源管理入口', async () => {
  const callControl = vi.fn(async (method: string) => {
    if (method === 'skill.hub.sources') {
      return { revision: 0, sources: [], secretsAvailable: false };
    }
    return { status: 'ready', items: [] };
  });
  const call = vi.fn(async (method: string) =>
    method === 'navigation.targets' ? { targets: { resources: 'resource-handle' } } : {},
  );
  render(
    <SkillCatalogPage
      client={{ call, callControl } as unknown as PluginSurfaceClient}
      listing={{ currentWorkspaceId: 'w1', workspaces: [] }}
    />,
  );
  fireEvent.click(screen.getByRole('tab', { name: '本地技能' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('skill.local.list', {
      scope: 'user',
      workspaceId: 'w1',
    }),
  );
  fireEvent.click(screen.getByRole('tab', { name: '公开技能' }));
  fireEvent.click(screen.getByRole('radio', { name: '插件' }));
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('navigation.open', { handle: 'resource-handle' }),
  );
  const manage = await screen.findAllByRole('button', { name: '管理来源' });
  await waitFor(() => expect(manage[0]).toHaveProperty('disabled', false));
  fireEvent.click(manage[0]!);
  const dialog = await screen.findByRole('dialog');
  expect(dialog.querySelector('button')).not.toBeNull();
});

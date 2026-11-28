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
          callControl,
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
    expect(mock).toHaveBeenLastCalledWith('skill.catalog.list', {
      scope: 'remote',
      workspaceId: 'w1',
    }),
  );
  expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(0);
});

it('展开搜索后实际筛选，Esc 清空后关闭并归还焦点', async () => {
  const mock = vi.fn(async () => ({ status: 'ready', items: [item] }));
  const page = view(mock);
  const trigger = page.getByRole('button', { name: '搜索技能' });
  fireEvent.click(trigger);
  const search = page.getByRole('searchbox');
  await waitFor(() =>
    expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(1),
  );
  fireEvent.change(search, { target: { value: 'unmatched' } });
  expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(0);
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(1);
  fireEvent.keyDown(search, { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  expect(page.queryByRole('searchbox')).toBeNull();
  expect(page.getAllByRole('combobox', { name: '范围' })).toHaveLength(1);
});

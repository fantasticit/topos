// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SkillCatalogPage } from '@/surface/SkillCatalogPage.js';

afterEach(cleanup);
const item = {
  name: 'guide',
  displayName: '方法',
  resource: { kind: 'local', origin: 'user', name: 'guide' },
};
function view(callControl: ReturnType<typeof vi.fn>) {
  return render(
    <SkillCatalogPage
      client={{ callControl } as unknown as PluginSurfaceClient}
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
  fireEvent.change(screen.getByRole('combobox', { name: '范围' }), { target: { value: 'remote' } });
  await waitFor(() =>
    expect(mock).toHaveBeenLastCalledWith('skill.catalog.list', {
      scope: 'remote',
      workspaceId: 'w1',
    }),
  );
  expect(page.container.querySelectorAll('.skill-resource-card')).toHaveLength(0);
});

import { useReducer, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { initialState, reduceApp } from '@/app/composition/app-state.js';
import { useGuardedAppDispatch } from '@/app/composition/use-guarded-navigation.js';
import { AppSidebar } from '@/app/shell/AppSidebar.js';
import { PluginsPane } from '@/app/composition/AppPanes.js';
import { surfaceLocations } from '@/app/routing/surface-location-store.js';
import { useWindowDraft } from '@/shared/ui/use-window-draft.js';
import { NavigationGuardProvider, NavigationGuardDialog } from '@/shared/ui/NavigationGuard.js';
import { useNavigationHistory } from '@/app/shell/use-navigation-history.js';

const row = {
  id: 'fixture-extension',
  version: '1',
  digest: 'd',
  source: 'bundled' as const,
  state: 'active' as const,
  capability: { title: '示例扩展', description: '用途说明', icon: null },
  surfaces: [],
};
const bridge = {
  call: async (method: string) => {
    if (method === 'plugin.list') {
      return [row];
    }
    if (method === 'plugin.installations.list') {
      return [];
    }
    return {
      ...row,
      title: row.capability.title,
      description: '',
      dependencies: [],
      contributions: { tools: 0, controls: 0, surfaces: [] },
    };
  },
};
function Harness({ dirty = false }: { dirty?: boolean }) {
  const [draft, setDraft] = useState(dirty);
  useWindowDraft(draft, 0, { active: () => true, discard: () => setDraft(false) });
  const [state, rawDispatch] = useReducer(reduceApp, {
    ...initialState(),
    route: 'plugins',
    workspaceId: 'w',
  });
  const dispatch = useGuardedAppDispatch(rawDispatch, state);
  const history = useNavigationHistory(
    state,
    async (target) => {
      surfaceLocations.restore(target.views ?? {});
      rawDispatch({ type: 'restore-location', location: target });
      return true;
    },
    ['w'],
  );
  return (
    <>
      <NavigationGuardDialog />
      <AppSidebar state={state} dispatch={dispatch} workspaces={[]} />
      <button onClick={history.goBack} disabled={!history.canBack} aria-label="后退" />
      <PluginsPane
        bridge={bridge}
        pluginCatalog={[row]}
        modes={[{ id: 'resource-fixture', label: '资源目录' }]}
      />
    </>
  );
}
afterEach(() => {
  cleanup();
  surfaceLocations.restore({});
});
it('详情页再次点击侧栏模块入口回列表，后退恢复原详情', async () => {
  surfaceLocations.restore({ unrelated: JSON.stringify({ item: 'retained' }) });
  render(<Harness />);
  fireEvent.click(await screen.findByText(/应用内置/));
  fireEvent.click(await screen.findByRole('button', { name: row.capability.title }));
  await waitFor(() => expect(document.querySelector('[data-plugin-detail]')).not.toBeNull());
  fireEvent.click(document.querySelector('[data-nav="catalog"]')!);
  await waitFor(() => expect(document.querySelector('[data-plugin-detail]')).toBeNull());
  expect(screen.getByRole('button', { name: row.capability.title })).toBeDefined();
  expect(surfaceLocations.snapshot().unrelated).toBe(JSON.stringify({ item: 'retained' }));
  fireEvent.click(screen.getByRole('button', { name: '后退' }));
  await waitFor(() => expect(document.querySelector('[data-plugin-detail]')).not.toBeNull());
});

it('取消离开确认不清空详情位置，也不新增根位置历史', async () => {
  render(
    <NavigationGuardProvider>
      <Harness dirty />
    </NavigationGuardProvider>,
  );
  fireEvent.click(await screen.findByText(/应用内置/));
  fireEvent.click(await screen.findByRole('button', { name: row.capability.title }));
  await waitFor(() => expect(document.querySelector('[data-plugin-detail]')).not.toBeNull());
  const previous = surfaceLocations.snapshot();
  fireEvent.click(document.querySelector('[data-nav="catalog"]')!);
  await screen.findByRole('dialog');
  fireEvent.click(screen.getByRole('button', { name: '返回编辑' }));
  expect(surfaceLocations.snapshot()).toBe(previous);
  expect(document.querySelector('[data-plugin-detail]')).not.toBeNull();
});

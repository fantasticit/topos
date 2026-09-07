// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SurfaceContext } from '@topos/ui/surface.js';
import { wikiSurface } from '@/surface/entry.js';
afterEach(cleanup);
it('运行中停用知识库会卸载页面并停止读取', async () => {
  const call = vi.fn().mockResolvedValue({ initialized: false, pages: [], links: [] });
  const context: SurfaceContext = {
    bridge: { call },
    workspaceId: 'one',
    workspaces: [],
    models: [],
    assets: [],
    summons: [],
    connectors: undefined,
    capabilities: [{ id: 'wiki', enabled: true }],
    onWorkspace: vi.fn(),
    onCompose: vi.fn(),
    onConfigureModel: vi.fn(),
    onManageSkills: vi.fn(),
  };
  const Component = wikiSurface.Component;
  const view = render(<Component active context={context} />);
  await waitFor(() => expect(call).toHaveBeenCalled());
  view.rerender(
    <Component active context={{ ...context, capabilities: [{ id: 'wiki', enabled: false }] }} />,
  );
  expect(view.container.childElementCount).toBe(0);
  const reads = call.mock.calls.length;
  view.rerender(
    <Component active context={{ ...context, workspaceId: 'two', capabilities: [] }} />,
  );
  expect(call).toHaveBeenCalledTimes(reads);
});

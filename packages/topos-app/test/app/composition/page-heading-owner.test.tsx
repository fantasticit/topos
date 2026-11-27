import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceHeader } from '@/app/composition/WorkspaceHeader.js';
import type { AppState } from '@/app/composition/app-state.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/model/plugin-catalog.js';

afterEach(cleanup);
const state = { route: 'fixture-page' } as AppState;
const common = {
  connected: true,
  current: undefined,
  navigation: { state },
  inspectorOpen: false,
  onToggleInspector: vi.fn(),
  routeTitle: '资源',
};
it('目录投影保留页头归属，只有显式声明时撤去宿主标题', () => {
  const catalog = pluginCatalogRowsOf([
    {
      id: 'fixture-owner',
      version: '1.0.0',
      digest: 'sha256:fixture',
      source: 'bundled',
      state: 'active',
      capability: { title: '资源', description: '条目', icon: null },
      surfaces: [
        {
          id: 'fixture-page',
          title: '资源',
          icon: 'package',
          slot: 'route',
          layout: 'page',
          lifecycle: 'runtime',
          headingOwner: 'surface',
        },
      ],
    },
  ]);
  expect(catalog[0]?.surfaces[0]?.headingOwner).toBe('surface');
  const view = render(<WorkspaceHeader {...common} />);
  expect(screen.queryByTestId('workbar')).not.toBeNull();
  view.rerender(
    <WorkspaceHeader
      {...common}
      surfaceOwnsHeading={catalog[0]?.surfaces[0]?.headingOwner === 'surface'}
    />,
  );
  expect(screen.queryByTestId('workbar')).toBeNull();
  view.rerender(<WorkspaceHeader {...common} surfaceOwnsHeading connected={false} />);
  expect(screen.queryByRole('status')).not.toBeNull();
  view.rerender(
    <WorkspaceHeader {...common} surfaceOwnsHeading subpage={{ title: '配置', onBack: vi.fn() }} />,
  );
  expect(screen.queryByTestId('workbar')).not.toBeNull();
});

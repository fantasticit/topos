import { render } from '@testing-library/react';

import { automationSurface } from '@topos/plugin-automation/surface/entry.js';
import type { SurfaceContext } from '@topos/ui/surface.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

type SurfaceOptions = Partial<
  Pick<SurfaceContext, 'assets' | 'capabilities' | 'models' | 'summons' | 'workspaces'>
>;

/** 直接渲染插件自己的界面；迁移后 App 不再内置 Automation 页面。 */
export function renderAutomationSurface(bridge: HostBridge, options: SurfaceOptions = {}) {
  const Component = automationSurface.Component;
  return render(
    <Component
      active
      context={{
        bridge,
        workspaceId: 'ws-1',
        workspaces: options.workspaces ?? [{ id: 'ws-1', name: '工作区', root: '/workspace' }],
        models: options.models ?? [],
        assets: options.assets ?? [],
        summons: options.summons ?? [],
        connectors: undefined,
        capabilities: options.capabilities ?? [{ id: 'automation', enabled: true }],
        onWorkspace: () => undefined,
        onCompose: () => undefined,
        onConfigureModel: () => undefined,
        onManageSkills: () => undefined,
      }}
    />,
  );
}

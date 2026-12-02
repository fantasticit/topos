/**
 * 旧会话里落过盘的实时卡实例，owner 已不再声明那块界面（升级撤下了）：平台不画，连通用卡都不画。
 * 判据只看「界面声明在不在」，不认识任何插件；owner 不在目录时照旧退回通用卡。中性夹具，断言结构。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';

import { liveInstanceStateOf } from '@/app/composition/use-live-instance-port.js';
import { LiveInstanceGroup } from '@/features/conversation/ui/transcript/LiveInstanceGroup.js';
import {
  LiveInstanceProvider,
  type LiveInstanceSurfaceState,
} from '@/features/conversation/ui/transcript/live-instance-context.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

afterEach(cleanup);

const OWNER = '@fixture/owner';
const surfaces = [
  { pluginId: OWNER, id: 'settings', slot: 'settings', title: '设置', pluginState: 'active' },
  { pluginId: OWNER, id: 'card', slot: 'transcript-card', title: '卡片', pluginState: 'active' },
] as unknown as readonly PluginCatalogSurface[];

describe('实时卡实例的界面状态', () => {
  it('owner 还在却不再声明这块界面：retired；owner 不在目录：missing；声明着：available', () => {
    expect(liveInstanceStateOf(surfaces, OWNER, 'removed')).toEqual({ kind: 'retired' });
    expect(liveInstanceStateOf(surfaces, '@fixture/gone', 'card')).toEqual({ kind: 'missing' });
    expect(liveInstanceStateOf(surfaces, OWNER, 'card')).toMatchObject({ kind: 'available' });
  });
});

function mount(state: LiveInstanceSurfaceState) {
  const rows = [
    { pluginOwner: OWNER, viewKey: 'k1', viewInstance: { surface: 'removed', payload: {} } },
  ] as never;
  return render(
    <LiveInstanceProvider port={{ stateOf: () => state, render: vi.fn(() => null) }}>
      <LiveInstanceGroup rows={rows} fallback={() => <div data-probe-fallback="true" />} />
    </LiveInstanceProvider>,
  );
}

describe('实时卡实例组', () => {
  it('界面已撤下：整组不画，也不退回通用卡', () => {
    const view = mount({ kind: 'retired' });
    expect(view.container.childElementCount).toBe(0);
  });

  it('owner 不在目录：照旧画通用卡', () => {
    const view = mount({ kind: 'missing' });
    expect(view.container.querySelector('[data-probe-fallback]')).not.toBeNull();
  });
});

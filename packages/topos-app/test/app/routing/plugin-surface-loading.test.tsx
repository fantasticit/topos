/**
 * 断连冻结按布局区分说明位置（change topos-plugin-surface-retention，UX S3b）：判据只有承载器的
 * 连接状态，说明条出不出只看目录里该界面的 `layout`——页面型（page / workspace / panel）出一条，
 * 非页面型（inline / popover）只冻结、不出说明条、不改尺寸。不按槽位、不按插件。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';
import type { PluginSurfaceBridge } from '@/app/routing/plugin-surface-host-types.js';
import type { PluginCatalogSurface } from '@/features/capabilities/data/index.js';

afterEach(cleanup);

type Layout = PluginCatalogSurface['layout'];

function bridgeOf(): PluginSurfaceBridge {
  let opened = 0;
  return {
    previewOrigin: 'http://127.0.0.1:43110',
    call: async (method) => {
      if (method !== 'plugin.surface.open') {
        return method === 'plugin.surface.renew' ? { expiresAt: Date.now() + 300_000 } : {};
      }
      opened += 1;
      return {
        path: `/plugin-surface/token-${String(opened)}/dist/index.html`,
        nonce: `nonce-${String(opened)}`,
        sessionToken: `token-${String(opened)}`,
        generation: 1,
        expiresAt: Date.now() + 300_000,
        execution: 'isolated',
      };
    },
  };
}

function surfaceOf(id: string, layout: Layout): PluginCatalogSurface {
  return {
    pluginId: '@fixture/owner',
    pluginState: 'active',
    id,
    title: `示例界面${id}`,
    icon: 'puzzle',
    slot: layout === 'popover' || layout === 'inline' ? 'composer-addon' : 'route',
    layout,
    lifecycle: 'runtime',
    execution: 'isolated',
  };
}

function Hosts(props: {
  readonly bridge: PluginSurfaceBridge | undefined;
  readonly surfaces: readonly PluginCatalogSurface[];
  readonly coversWorkbar?: boolean | undefined;
}) {
  return props.surfaces.map((surface) => (
    <div key={surface.id} data-fixture-slot={surface.id}>
      <PluginSurfaceHost
        active
        bridge={props.bridge}
        surface={surface}
        coversWorkbar={props.coversWorkbar}
      />
    </div>
  ));
}

const notices = (root: ParentNode = document) =>
  root.querySelectorAll('[data-surface-state="disconnected"]');
const frameOf = (id: string) =>
  document.querySelector<HTMLIFrameElement>(`iframe[data-plugin-surface="${id}"]`);

async function disconnectAfterOpen(
  surfaces: readonly PluginCatalogSurface[],
  coversWorkbar?: boolean,
) {
  const bridge = bridgeOf();
  const view = render(<Hosts bridge={bridge} surfaces={surfaces} coversWorkbar={coversWorkbar} />);
  await waitFor(() => {
    for (const surface of surfaces) {
      expect(frameOf(surface.id)).not.toBeNull();
    }
  });
  const frames = surfaces.map((surface) => frameOf(surface.id));
  view.rerender(<Hosts bridge={undefined} surfaces={surfaces} coversWorkbar={coversWorkbar} />);
  return frames;
}

describe('断连冻结：说明条只给页面型布局', () => {
  it.each<Layout>(['page', 'workspace', 'panel'])(
    '页面型（%s）断连：内容原位冻结，顶部出一条说明',
    async (layout) => {
      const [frame] = await disconnectAfterOpen([surfaceOf('p', layout)]);
      expect(frameOf('p')).toBe(frame);
      expect(frame?.hasAttribute('inert')).toBe(true);
      expect(notices()).toHaveLength(1);
    },
  );

  it.each<Layout>(['inline', 'popover'])(
    '非页面型（%s）断连：只冻结（同一 iframe、不可交互、标记为冻结），不出说明条',
    async (layout) => {
      const [frame] = await disconnectAfterOpen([surfaceOf('n', layout)]);
      expect(frameOf('n')).toBe(frame);
      expect(frame?.hasAttribute('inert')).toBe(true);
      expect(frame?.closest('[data-surface-frozen="true"]')).not.toBeNull();
      expect(notices()).toHaveLength(0);
    },
  );

  it.each<Layout>(['inline', 'popover'])(
    '非页面型（%s）挂载点声明处在遮挡工作栏的弹窗里：断连时同样出一条说明（S3b 补充规则）',
    async (layout) => {
      const [frame] = await disconnectAfterOpen([surfaceOf('m', layout)], true);
      expect(frameOf('m')).toBe(frame);
      expect(frame?.hasAttribute('inert')).toBe(true);
      expect(notices()).toHaveLength(1);
    },
  );

  it('同屏多个小槽位与一张页面同时断连：整屏只有页面那一条说明', async () => {
    await disconnectAfterOpen([
      surfaceOf('band', 'inline'),
      surfaceOf('card', 'inline'),
      surfaceOf('meter', 'popover'),
      surfaceOf('page', 'page'),
    ]);
    expect(notices()).toHaveLength(1);
    const slot = document.querySelector('[data-fixture-slot="page"]') as HTMLElement;
    expect(notices(slot)).toHaveLength(1);
  });
});

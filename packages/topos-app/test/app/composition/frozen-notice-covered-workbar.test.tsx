/**
 * 断连说明与遮挡工作栏的容器（change topos-plugin-surface-retention，UX S3b 补充规则，ux 评审
 * 2026-10-30）：非页面型界面平时把断连交给工作栏「未连接」表达；挂在遮挡工作栏的弹窗里时工作栏
 * 看不见，所以设置弹窗（插件栏目、诊断块）与工作栏弹窗里的 inline 界面断连时同样出一条说明。
 * 同一 inline 界面挂在工作栏可见处（输入框扩展）时仍不出。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { ConversationOverlayDialog } from '@/app/composition/ConversationOverlays.js';
import { PluginComposerAddons } from '@/app/composition/PluginComposerAddons.js';
import { RetainedSettingsSurfaces } from '@/app/composition/RetainedSettingsSurfaces.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type {
  PluginCatalogRow,
  PluginCatalogSurface,
} from '@/features/capabilities/data/plugin-catalog.js';

afterEach(cleanup);

function bridgeOf(): HostBridge {
  let opened = 0;
  return {
    previewOrigin: 'http://127.0.0.1:43110',
    call: async (method: string) => {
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
    attach() {},
    subscribe: () => () => {},
    close() {},
    closed: new Promise(() => undefined),
  };
}

function inline(id: string, extra: Partial<PluginCatalogSurface>): PluginCatalogSurface {
  return {
    pluginId: '@fixture/owner',
    pluginState: 'active',
    id,
    title: `示例界面${id}`,
    icon: 'puzzle',
    slot: 'settings',
    layout: 'inline',
    lifecycle: 'runtime',
    execution: 'isolated',
    ...extra,
  };
}

function catalogOf(surfaces: readonly PluginCatalogSurface[]): PluginCatalogRow[] {
  return [
    {
      id: '@fixture/owner',
      version: '1.0.0',
      digest: 'sha256:1',
      source: 'bundled',
      state: 'active',
      capability: { title: '示例', description: '示例插件', icon: null },
      surfaces,
    } as PluginCatalogRow,
  ];
}

const notices = () => document.querySelectorAll('[data-surface-state="disconnected"]');
const frameOf = (id: string) =>
  document.querySelector<HTMLIFrameElement>(`iframe[data-plugin-surface="${id}"]`);

/** 连上、等界面挂进文档，再断连；返回断连前的 iframe。 */
async function disconnect(id: string, at: (bridge: HostBridge | undefined) => ReactElement) {
  const view = render(at(bridgeOf()));
  await waitFor(() => expect(frameOf(id)).not.toBeNull());
  const frame = frameOf(id);
  view.rerender(at(undefined));
  return frame;
}

describe('非页面型界面挂在遮挡工作栏的弹窗里断连', () => {
  it('设置弹窗的插件栏目（inline）：原位冻结，并出一条说明', async () => {
    const surface = inline('pane', { settingsPlacement: 'pane' });
    const frame = await disconnect('pane', (bridge) => (
      <RetainedSettingsSurfaces
        open
        nav={[
          {
            id: 'preferences',
            title: '偏好',
            items: [{ key: 'plugin:pane', title: '示例', description: '示例', surface }],
          },
        ]}
        pane="plugin:pane"
        catalog={catalogOf([surface])}
        platform={{ bridge }}
        onDismiss={() => undefined}
      />
    ));
    expect(frameOf('pane')).toBe(frame);
    expect(frame?.hasAttribute('inert')).toBe(true);
    expect(notices()).toHaveLength(1);
  });

  it('设置弹窗「诊断」里的插件诊断块（inline）：原位冻结，并出一条说明', async () => {
    const surface = inline('diag', { settingsPlacement: 'diagnostics' });
    const frame = await disconnect('diag', (bridge) => (
      <RetainedSettingsSurfaces
        open
        nav={[]}
        pane="diagnostics"
        catalog={catalogOf([surface])}
        platform={{ bridge }}
        onDismiss={() => undefined}
      />
    ));
    expect(frameOf('diag')).toBe(frame);
    expect(frame?.hasAttribute('inert')).toBe(true);
    expect(notices()).toHaveLength(1);
  });

  it('工作栏弹窗（inline）：原位冻结，并出一条说明', async () => {
    const surface = inline('overlay', { slot: 'conversation-overlay' });
    const frame = await disconnect('overlay', (bridge) => (
      <ConversationOverlayDialog
        open
        bridge={bridge}
        conversation={{ sessionId: 's1', title: '第一问', pulse: 1 }}
        surface={surface}
        onClose={() => undefined}
      />
    ));
    expect(frameOf('overlay')).toBe(frame);
    expect(frame?.hasAttribute('inert')).toBe(true);
    expect(notices()).toHaveLength(1);
  });

  it('同一 inline 界面挂在输入框扩展（工作栏可见）：只冻结，不出说明', async () => {
    const surface = inline('addon', { slot: 'composer-addon', composerPlacement: 'above' });
    const frame = await disconnect('addon', (bridge) => (
      <PluginComposerAddons placement="above" catalog={catalogOf([surface])} bridge={bridge} />
    ));
    expect(frameOf('addon')).toBe(frame);
    expect(frame?.hasAttribute('inert')).toBe(true);
    expect(notices()).toHaveLength(0);
  });
});

/**
 * 输入框工具条浮层扩展的真浏览器验收页（design §23.11，S-APP-09「实现验收」）。
 *
 * `?scheme=light|dark&surface=<界面地址>&surfaceId=<界面标识>&title=<标题>&icon=<图标>`。平台包里
 * 不写任何插件的界面或数据：做实现验收时由命令行传入真实 owner 的界面产物地址（命令见
 * design §23.11）。缺席时用一张中性的合成界面。插件 control 调用一律回 `window.__TOPOS_CONTROL__`
 * 注入的那份结果（缺席即空对象）。
 */
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import {
  ComposerToolbarProvider,
  ComposerToolbarSlot,
} from '@/features/conversation/ui/composer/composer-toolbar-context.js';
import { PluginComposerToolbar } from '@/app/composition/PluginComposerToolbar.js';
import type { PluginCatalogRow } from '@/features/capabilities/data/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const surfaceId = query.get('surfaceId') ?? 'fixture-meter';
const surfaceUrl = query.get('surface') ?? '/test/composer-popover-surface.html';
const PLUGIN = '@fixture/meter-owner';
const control = (window as { __TOPOS_CONTROL__?: unknown }).__TOPOS_CONTROL__ ?? {};

const catalog: readonly PluginCatalogRow[] = [
  {
    id: PLUGIN,
    version: '1.0.0',
    digest: 'sha256:fixture',
    source: 'bundled',
    state: 'active',
    capability: { title: '夹具', description: '验收夹具', icon: null },
    surfaces: [
      {
        pluginId: PLUGIN,
        pluginState: 'active',
        id: surfaceId,
        title: query.get('title') ?? '夹具计量',
        icon: query.get('icon') ?? 'database',
        slot: 'composer-addon',
        layout: 'popover',
        lifecycle: 'runtime',
      },
    ],
  },
];

const bridge = {
  previewOrigin: location.origin,
  call(method: string): Promise<unknown> {
    if (method === 'plugin.surface.open') {
      const url = new URL(surfaceUrl, location.origin);
      url.searchParams.set('nonce', 'shot-nonce');
      url.searchParams.set('generation', '1');
      return Promise.resolve({
        path: `${url.pathname}${url.search}`,
        nonce: 'shot-nonce',
        sessionToken: 'shot-session',
        generation: 1,
      });
    }
    return Promise.resolve(method === 'plugin.call' ? control : {});
  },
};

const appearance = {
  tokens: () => ({ appearance: { scheme, typeSize: 14 } }),
  installThemePack: () => undefined,
  applyTheme: () => undefined,
  previewThemePack: () => undefined,
  clearPreview: () => undefined,
};

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <ComposerToolbarProvider>
      <main
        data-composer-popover-shot
        style={{
          height: 440,
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'flex-end',
          padding: 24,
        }}
      >
        <ComposerToolbarSlot />
        <PluginComposerToolbar
          appearance={appearance}
          bridge={bridge}
          catalog={catalog}
          conversation={{ sessionId: 'shot', title: '验收', pulse: 1, phase: 'idle' }}
          workspace={{ id: 'w1', name: '示例' }}
        />
      </main>
    </ComposerToolbarProvider>
  </ConfigProvider>,
);

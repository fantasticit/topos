import { createRoot } from 'react-dom/client';

import 'antd/dist/reset.css';
import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { themePackFixture } from './fixtures/theme-pack.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/ui/markdown.css';

const title = '用于验证缓存页面返回时仍然保留内容与操作状态的较长标题';
const options = new URLSearchParams(location.search);
const scheme = options.get('scheme') === 'dark' ? 'dark' : 'light';
const wallpaper = options.get('wallpaper') === 'on';
const skin = themePackFixture(
  `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="#245479"/><path d="M-30 120L120 -30M40 190L190 40" stroke="#86BADA" stroke-width="24" opacity=".7"/><circle cx="80" cy="80" r="28" fill="#B8A775" opacity=".8"/></svg>')}`,
  {
    appearance: scheme,
    colors: {
      accent: '#448ACA',
      secondary: '#A67A38',
      surface: scheme === 'dark' ? '#161B29' : '#F6F5F1',
      text: scheme === 'dark' ? '#F4F0E7' : '#20242C',
    },
  },
);
const bridge: HostBridge = {
  previewOrigin: location.origin,
  async call(method) {
    if (method === 'desktop.settings') {
      return {
        appearance: { scheme, ...(wallpaper ? { skinId: skin.id } : {}) },
        displayName: '示例用户',
      };
    }
    if (method === 'appearance.theme-packs') {
      return wallpaper ? [skin] : [];
    }
    if (method === 'plugin.list') {
      return [
        {
          id: '@fixture/cache',
          version: '1.0.0',
          digest: 'sha256:cache',
          source: 'bundled',
          state: 'active',
          capability: {
            key: 'fixture-cache',
            title: '夹具',
            description: '页面切换验收',
            icon: null,
          },
          enablement: { enabled: true, selfEnabled: true },
          surfaces: [
            {
              id: 'fixture-route',
              title,
              icon: 'puzzle',
              slot: 'route',
              layout: 'page',
              lifecycle: 'runtime',
              navPlacement: 'primary',
              order: 10,
            },
          ],
        },
      ];
    }
    if (method === 'plugin.surface.open') {
      document.documentElement.dataset.surfaceOpens = String(
        Number(document.documentElement.dataset.surfaceOpens ?? '0') + 1,
      );
      return {
        path: '/test/plugin-route-cache-surface.ts',
        nonce: 'cache-nonce',
        sessionToken: 'cache-session',
        generation: 1,
        execution: 'embedded',
        exportName: 'mountPluginSurface',
      };
    }
    if (method === 'workspace.list') {
      return [{ id: 'main', name: '示例工作区' }];
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return [];
    }
    if (method === 'model.list') {
      return {
        currentId: 'm1',
        channels: [],
        profiles: [
          {
            id: 'm1',
            channelId: 'c1',
            channelDisplayName: '示例渠道',
            displayName: '示例模型',
            remoteModelId: 'demo',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
            available: true,
          },
        ],
      };
    }
    if (method === 'plugin.commands') {
      return { commands: [], rejected: [] };
    }
    return {};
  },
  attach() {},
  subscribe() {
    return () => undefined;
  },
  close() {},
  closed: new Promise<void>(() => undefined),
};

createRoot(document.getElementById('root')!).render(
  <App
    bridge={bridge}
    initial={{
      ...initialState(),
      route: options.get('route') === 'plugins' ? 'plugins' : 'fixture-route',
      workspaceId: 'main',
      scheme,
      ...(wallpaper ? { skin, skins: [skin] } : {}),
    }}
  />,
);

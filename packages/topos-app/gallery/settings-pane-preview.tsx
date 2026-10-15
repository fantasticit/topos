/**
 * 设置弹窗里插件那一格的实现验收预览（design §23.13 A-01..A-04）。
 *
 * 平台不认识任何插件：那一格的标题、说明与 iframe 地址都由查询参数给（`paneTitle` /
 * `paneDesc` / `paneSrc`），截图脚本把 owner 的预览页地址递进来。
 * `frame=pane`（缺省）| `failed`（打开界面失败）| `disabled`（1.5 秒后插件停用）；`scheme=dark`。
 */
import { ConfigProvider } from 'antd';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

import { AppSettings } from '@/app/composition/AppSettings.js';
import { pluginCatalogRowsOf } from '@/features/capabilities/data/index.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
const frame = query.get('frame') ?? 'pane';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

function catalogIn(state: string) {
  return pluginCatalogRowsOf([
    {
      id: '@fixture/settings-pane-owner',
      version: '0.0.1',
      digest: 'fixture',
      source: 'bundled',
      state,
      capability: { title: query.get('paneTitle') ?? '示例', description: '', icon: null },
      surfaces: [
        {
          id: 'settings',
          title: query.get('paneTitle') ?? '示例',
          icon: 'gear',
          slot: 'settings',
          layout: 'panel',
          lifecycle: 'runtime',
          settingsPlacement: 'pane',
          settingsGroup: 'model',
          description: query.get('paneDesc') ?? '示例说明',
        },
      ],
    },
  ]);
}

const src = new URL(query.get('paneSrc') ?? '/', location.href);
const bridge = {
  previewOrigin: src.origin,
  call: async (method: string) => {
    if (method === 'plugin.surface.open' && frame !== 'failed') {
      return { path: `${src.pathname}${src.search}`, nonce: 'n', sessionToken: 't', generation: 1 };
    }
    throw new Error('unavailable');
  },
};
const workspaces = [{ id: 'w1', name: '示例工作区' }];

function Preview() {
  const [state, setState] = useState('active');
  useEffect(() => {
    if (frame !== 'disabled') {
      return undefined;
    }
    const timer = setTimeout(() => setState('disabled'), 1500);
    return () => clearTimeout(timer);
  }, []);
  return (
    <AppSettings
      scheme={scheme}
      dispatch={() => undefined}
      models={[]}
      onSaveName={() => undefined}
      onLoadStats={async () => ({}) as never}
      onCheckDoctor={async () => ({}) as never}
      onInspectRun={async () => ({}) as never}
      pluginCatalog={catalogIn(state)}
      pluginPlatform={{ bridge, workspaces, workspace: workspaces[0] }}
    />
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)} button={{ autoInsertSpace: false }}>
    <Preview />
  </ConfigProvider>,
);

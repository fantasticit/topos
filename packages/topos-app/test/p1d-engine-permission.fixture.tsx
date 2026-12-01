/**
 * P1-d 浏览器夹具：真实 `AppComposer` 底栏在「这一句选中了引擎」时的四档权限菜单（S02/S10）。
 *
 * 查询参数：`scheme=light|dark`；`levels=逗号分隔的档位`（缺省为不含只读的三档，模拟某引擎只读档
 * 不可执行）；`mode=sandbox` 不给引擎上下文，看主模型那一路的三档菜单原样。
 * 选中的档写到 `html[data-p1d-permission]`，供用例核对。只用中性样本，不连宿主。
 */
import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { SessionEnginePermission } from '@topos/plugin-contract';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { ComposerEnginePermissionContext } from '@/features/conversation/ui/composer/engine-permission-context.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import layout from '@/shared/ui/layout.module.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const levels = (query.get('levels') ?? 'ask-outside,native-auto,full')
  .split(',')
  .filter(Boolean) as SessionEnginePermission[];

function Fixture() {
  const [value, setValue] = useState<SessionEnginePermission | undefined>('ask-outside');
  const engine = useMemo(
    () => ({
      value,
      levels,
      onChange: (level: SessionEnginePermission) => {
        document.documentElement.dataset['p1dPermission'] = level;
        setValue(level);
      },
    }),
    [value],
  );
  const composer = (
    <AppComposer
      workspaceId="w"
      workspaces={[{ id: 'w', name: '示例工作区' }]}
      sandboxMode="workspace-write"
      placement="transcript"
      dispatch={(action) => {
        if (action.type === 'sandbox') {
          document.documentElement.dataset['p1dSandbox'] = action.sandboxMode;
        }
      }}
    />
  );
  return (
    <main
      className={layout.main}
      data-main="transcript"
      style={{ minHeight: '100vh', display: 'flex', padding: 16, boxSizing: 'border-box' }}
    >
      <div className={layout.stage} style={{ justifyContent: 'flex-end', width: '100%' }}>
        {query.get('mode') === 'sandbox' ? (
          composer
        ) : (
          <ComposerEnginePermissionContext.Provider value={engine}>
            {composer}
          </ComposerEnginePermissionContext.Provider>
        )}
      </div>
    </main>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <Fixture />
  </ConfigProvider>,
);

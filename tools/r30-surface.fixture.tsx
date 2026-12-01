import 'antd/dist/reset.css';
import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { Launchpad } from '@/app/composition/Launchpad.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import { SettingsShell } from '@/app/composition/SettingsShell.js';
import { SYSTEM_SETTINGS_PAGES } from '@/app/composition/system-settings-pages.js';
import { settingsNavOf } from '@/app/composition/settings-nav.js';
import { useSettingsPane } from '@/app/composition/use-settings-pane.js';
import { CompanionApp } from '../packages/topos-plugin-companions/src/surface/CompanionApp.js';
import { createPort } from '../packages/topos-plugin-companions/src/surface/port.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/ui-material.css';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
document.documentElement.dataset.colorScheme = scheme;
function Fixture() {
  const [draft, setDraft] = useState('');
  const [opened, setOpened] = useState('');
  const [settings, setSettings] = useState(query.get('case') === 'settings');
  const bridge = useMemo(
    () =>
      ({
        call: async () => ({}),
        subscribe: () => () => undefined,
      }) as unknown as HostBridge,
    [],
  );
  const pages = useMemo(
    () =>
      SYSTEM_SETTINGS_PAGES.map((page) => ({
        ...page,
        component: () => <div data-fixture-page={page.id} />,
      })),
    [],
  );
  const nav = useMemo(() => settingsNavOf(['shortcuts'], [], pages), [pages]);
  const pane = useSettingsPane(query.get('old') ?? 'shortcuts', nav, settings);
  const port = useMemo(
    () =>
      createPort(
        {
          call: async (method, params) => {
            if (method === 'conversation.open') {
              setOpened(String(params?.sessionId));
            }
            return {};
          },
          callControl: async (method, params) => {
            if (method === 'companions.list') {
              return [
                { id: 'primary', name: '梅莉', productIdentity: true, status: 'active' },
                { id: 'legacy', name: '旧专家', canonicalSessionId: 'original', status: 'active' },
                {
                  id: 'archived',
                  name: '归档专家',
                  canonicalSessionId: 'archived-original',
                  status: 'archived',
                },
              ];
            }
            if (method === 'companions.ensure-main') {
              if (query.get('mutation') === 'expert') {
                return { sessionId: 'replacement-session' };
              }
              return { sessionId: params?.id === 'legacy' ? 'original' : 'archived-original' };
            }
            return [];
          },
          onLocation: () => () => undefined,
        },
        'w1',
      ),
    [],
  );
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <div
        data-fixture-ready
        data-opened={opened}
        style={{
          color: 'var(--text-primary)',
          background: 'var(--surface-page)',
          minHeight: '100vh',
          padding: 24,
        }}
      >
        {query.get('case') === 'experts' ? (
          <CompanionApp port={port} input={{}} />
        ) : (
          <TaskRuntimeProvider
            bridge={bridge}
            workspaceId="w1"
            workspaces={[{ id: 'w1', name: '验证工作区' }]}
            refresh={async () => undefined}
            open={(_w, id) => setOpened(id)}
            create={async () => undefined}
            select={async () => undefined}
            prefill={() => undefined}
            configureModel={() => setSettings(true)}
            modelReady
          >
            <div style={{ maxWidth: 920, margin: '0 auto' }}>
              <Launchpad />
              <textarea
                data-task-draft
                aria-label="任务输入"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                style={{
                  width: '100%',
                  minHeight: 140,
                }}
              />
            </div>
          </TaskRuntimeProvider>
        )}
        <SettingsShell
          open={settings}
          tab={pane.pane}
          nav={nav}
          pages={pages}
          retained={null}
          renderPage={() => null}
          onPick={pane.pick}
          onClose={() => setSettings(false)}
        />
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);

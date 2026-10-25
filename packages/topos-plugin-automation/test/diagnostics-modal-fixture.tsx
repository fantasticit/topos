import { ConfigProvider, Modal, theme } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { mountPluginSurface } from '@/surface/diagnostics/embedded.js';
import '@/surface/standalone.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
const longList = new URLSearchParams(location.search).get('list') === 'long';
document.documentElement.dataset['scheme'] = scheme;

const client: PluginSurfaceClient = {
  call: async (method) => (method === 'appearance.tokens' ? { appearance: { scheme } } : undefined),
  callControl: async () => ({
    tasks: longList
      ? Array.from({ length: 60 }, (_, index) => ({
          taskId: `task-${index}`,
          name: `定时任务 ${index}`,
          enabled: true,
          runCount: 1,
          unreadable: '',
        }))
      : [],
    sessions: [],
    unreadableWorkspaces: [],
  }),
  subscribe: () => () => undefined,
  report: async () => undefined,
  onInstances: () => () => undefined,
  close: () => undefined,
};

function EmbeddedDiagnostics() {
  const surface = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = surface.current;
    if (element === null) {
      return;
    }
    let dispose: (() => void) | undefined;
    let closed = false;
    void mountPluginSurface(element, client).then((unmount) => {
      if (closed) {
        unmount();
      } else {
        dispose = unmount;
      }
    });
    return () => {
      closed = true;
      dispose?.();
    };
  }, []);
  return <div ref={surface} data-plugin-surface-root="automation-diagnostics" />;
}

function Fixture() {
  const [settingsOpen, setSettingsOpen] = useState(true);
  return (
    <ConfigProvider
      theme={{ algorithm: scheme === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm }}
    >
      <Modal
        open={settingsOpen}
        title="设置"
        footer={null}
        zIndex={1000}
        onCancel={() => setSettingsOpen(false)}
      >
        <EmbeddedDiagnostics />
      </Modal>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);

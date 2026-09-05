import { createRoot } from 'react-dom/client';

import { ConnectorsPane } from '@/AppPanes.js';
import type { CapabilityRow } from '@/live-state.js';
import shell from '@/app-shell.module.css';
import 'antd/dist/reset.css';
import '@/tokens.css';
import '@/antd-button.css';

const capabilities: CapabilityRow[] = Array.from({ length: 18 }, (_, index) => ({
  id: index === 0 ? 'memory' : `plugin-${String(index)}`,
  packageName: `@topos/plugin-${String(index)}`,
  enabled: true,
  selfEnabled: true,
  ...(index === 1 ? { needsConfig: '需要完成模型配置。'.repeat(100) } : {}),
}));

createRoot(document.getElementById('root') as HTMLElement).render(
  <div className={shell.stage} style={{ height: '100vh' }}>
    <main className={shell.body} data-plugin-scroll="true">
      <ConnectorsPane capabilities={capabilities} defaultTab="plugins" />
    </main>
  </div>,
);

import { createRoot } from 'react-dom/client';

import { PluginsPane } from '@/app/composition/AppPanes.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import shell from '@/shared/ui/layout.module.css';
import 'antd/dist/reset.css';

const capabilities: CapabilityRow[] = Array.from({ length: 18 }, (_, index) => ({
  id: index === 0 ? 'fixture-pinned' : `plugin-${String(index)}`,
  packageName: index === 0 ? '@fixture/plugin-pinned' : `@topos/plugin-${String(index)}`,
  enabled: true,
  selfEnabled: true,
  ...(index === 1 ? { needsConfig: '需要完成模型配置。'.repeat(100) } : {}),
}));

createRoot(document.getElementById('root') as HTMLElement).render(
  <div className={shell.stage} style={{ height: '100vh' }}>
    <main className={shell.body} data-plugin-scroll="true">
      <PluginsPane
        capabilities={capabilities}
        defaultTab="plugins"
        onSetCapabilityEnabled={() => undefined}
      />
    </main>
  </div>,
);

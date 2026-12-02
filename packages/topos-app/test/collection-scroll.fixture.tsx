import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { CollectionShell } from '@topos/ui/v6.js';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import host from '@/app/routing/plugin-surface-host.module.css';
import '@/shared/theme/tokens.css';
import '@/shared/theme/ui-material.css';
import 'antd/dist/reset.css';

/** 用真实集合壳与嵌入高度链验收超出内容，不用模拟 scrollHeight。 */
function Fixture() {
  const [query, setQuery] = useState('');
  return (
    <SurfaceConfigProvider scheme="light">
      <div style={{ height: 360, width: 640, overflow: 'hidden' }}>
        <div className={host.surface} data-surface-layout="page">
          <div className={host.embedded}>
            <div data-plugin-surface-root="fixture-collection">
              <CollectionShell
                title="资源集合"
                query={query}
                onQuery={setQuery}
                status="ready"
                tabs={{
                  value: 'all',
                  items: [{ id: 'all', label: '全部' }],
                  label: '资源范围',
                  onChange: () => undefined,
                }}
              >
                {Array.from({ length: 40 }, (_, index) => (
                  <button key={index} style={{ height: 80 }} data-entry={index}>
                    {index + 1}
                  </button>
                ))}
              </CollectionShell>
            </div>
          </div>
        </div>
      </div>
    </SurfaceConfigProvider>
  );
}
createRoot(document.getElementById('root') as HTMLElement).render(<Fixture />);

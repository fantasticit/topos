/**
 * 设置右栏承载「内嵌执行」插件面板的几何夹具：外框用真实的 `.content`（滚动区）、
 * `.surface`（插件那一格）与 `.embedded`（挂载点）三份样式，正文是一摞定高卡片。
 * 不认识任何具体插件——量的是平台这三层的盒模型。
 */
import { createRoot } from 'react-dom/client';

import settings from '@/app/composition/app-settings.module.css';
import pane from '@/app/composition/plugin-settings-pane.module.css';
import host from '@/app/routing/plugin-surface-host.module.css';
import '@/shared/theme/tokens.css';

const count = Number(new URLSearchParams(location.search).get('cards') ?? '12');

function Fixture() {
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div className={settings.content ?? ''} data-settings-scroll="true">
        <div className={pane.surface ?? ''} data-plugin-settings-pane="fixture">
          <div className={host.embedded ?? ''} data-plugin-surface="fixture">
            <div data-plugin-surface-root="fixture">
              {Array.from({ length: count }, (_, index) => (
                <div
                  key={index}
                  data-fixture-card={index}
                  style={{ height: 120, marginBottom: 12, border: '1px solid #888' }}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(<Fixture />);

/**
 * 设置右栏承载「内嵌执行」插件面板的几何夹具：外框用真实的 `.content`（滚动区）、
 * `.surface`（插件那一格）与 `.embedded`（挂载点）三份样式，正文是一摞定高卡片。
 * 不认识任何具体插件——量的是平台这三层的盒模型。
 *
 * `?mode=frame`：iframe + 页面布局的那一种，按真实层次摆五层——滚动区、常驻保留层
 * （`RetainedSettingsSurfaces`）、插件那一格、宿主外框（`LoadingSurface`，`data-surface-layout=page`）、
 * iframe。iframe 的缺省高度是 150px，任何一层断了确定高度，它就退回这个值。
 */
import { createRoot } from 'react-dom/client';

import settings from '@/app/composition/app-settings.module.css';
import pane from '@/app/composition/plugin-settings-pane.module.css';
import host from '@/app/routing/plugin-surface-host.module.css';
import '@/shared/theme/tokens.css';

const params = new URLSearchParams(location.search);
const count = Number(params.get('cards') ?? '12');

function FrameFixture() {
  return (
    <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div className={settings.content ?? ''} data-settings-scroll="true">
        {/* 另一格被保留、此刻不显示：`hidden` 不许被保留层的 `display` 盖掉。 */}
        <div className={settings.retainedSettingsSurface ?? ''} hidden data-fixture-hidden="true">
          <div style={{ height: 300 }}>hidden</div>
        </div>
        <div className={settings.retainedSettingsSurface ?? ''}>
          <div className={pane.surface ?? ''} data-plugin-settings-pane="fixture">
            <div
              className={host.surface ?? ''}
              data-surface-layout="page"
              data-surface-ready="true"
            >
              <iframe
                className={host.frame ?? ''}
                data-plugin-surface="fixture"
                title="fixture"
                srcDoc="<div style='height:2000px'>tall</div>"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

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

createRoot(document.getElementById('root') as HTMLElement).render(
  params.get('mode') === 'frame' ? <FrameFixture /> : <Fixture />,
);

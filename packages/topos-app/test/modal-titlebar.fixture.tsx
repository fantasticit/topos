import { X } from '@phosphor-icons/react';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import styles from '@/app/composition/conversation-views.module.css';
import { applyWindowChromeFromEnv } from '@/platform/desktop/window-chrome.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { AppModal } from '@/shared/ui/AppOverlay.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/native-chrome.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

/**
 * 大弹窗与桌面标题栏安全区的对照台。`?shell=desktop` 时与桌面壳一致地写上
 * 平台与标题栏开关（macOS 叠加式标题栏），否则是普通网页。
 */
const params = new URLSearchParams(location.search);
const desktop = params.get('shell') === 'desktop';
if (desktop) {
  Object.defineProperty(window.navigator, 'userAgent', {
    configurable: true,
    value: 'Macintosh; Mac OS X',
  });
  Object.assign(window, { __TAURI_INTERNALS__: {} });
}
applyWindowChromeFromEnv(window);

const kind = params.get('kind') === 'reader' ? 'reader' : 'trace';

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme('light')}>
    {kind === 'trace' ? (
      <AppModal
        open
        centered
        className={styles.dialog ?? ''}
        closable={{ 'aria-label': '关闭轨迹', closeIcon: <X size={18} /> }}
        footer={null}
        onCancel={() => undefined}
        title={<strong>轨迹</strong>}
        width={1180}
      >
        <div style={{ height: '100%' }}>轨迹内容</div>
      </AppModal>
    ) : (
      <AppModal
        open
        centered
        className="skill-reader-modal"
        footer={null}
        onCancel={() => undefined}
        title="技能详情"
        width={920}
      >
        <div style={{ height: 3000 }}>技能正文</div>
      </AppModal>
    )}
  </ConfigProvider>,
);

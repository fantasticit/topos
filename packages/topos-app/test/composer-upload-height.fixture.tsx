import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import layout from '@/shared/ui/layout.module.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
if (query.get('wallpaper') === 'on') {
  document.documentElement.dataset['bgImage'] = 'on';
  document.documentElement.dataset['bgMask'] = 'on';
  document.documentElement.style.backgroundImage =
    'linear-gradient(115deg, hsl(var(--tone-indigo)) 0%, hsl(var(--tone-violet)) 48%, hsl(var(--tone-amber)) 100%)';
} else {
  document.body.style.background = 'hsl(var(--background))';
}

let finishUpload: (() => void) | undefined;
(window as Window & { __finishUpload?: () => void }).__finishUpload = () => finishUpload?.();

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main
      className={layout.main}
      data-main="transcript"
      style={{ minHeight: '100vh', display: 'flex', padding: 24 }}
    >
      <div className={layout.stage} style={{ justifyContent: 'flex-end', width: '100%' }}>
        <p
          data-transcript-under-composer="true"
          style={{
            position: 'absolute',
            bottom: 52,
            left: 40,
            right: 40,
            color: 'hsl(var(--foreground))',
            fontSize: 16,
          }}
        >
          已完成文档生成。文件保存在当前工作区中，可从文件列表查看。
        </p>
        <AppComposer
          workspaceId="fixture"
          sandboxMode="workspace-write"
          placement="transcript"
          dispatch={() => undefined}
          onUpload={(file, feedback) =>
            new Promise((resolve) => {
              feedback?.onProgress(Math.floor(file.size / 2));
              finishUpload = () => resolve({ path: 'uploads/report.pdf' });
            })
          }
        />
      </div>
    </main>
  </ConfigProvider>,
);

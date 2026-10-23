import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { AppComposer } from '@/features/conversation/ui/composer/AppComposer.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

let finishUpload: (() => void) | undefined;
(window as Window & { __finishUpload?: () => void }).__finishUpload = () => finishUpload?.();

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main data-main style={{ minHeight: '100vh', display: 'grid', alignItems: 'end', padding: 24 }}>
      <AppComposer
        workspaceId="fixture"
        sandboxMode="workspace-write"
        placement="transcript"
        dispatch={() => undefined}
        onUpload={() =>
          new Promise((resolve) => {
            finishUpload = () => resolve({ path: 'uploads/report.pdf' });
          })
        }
      />
    </main>
  </ConfigProvider>,
);

import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { RequestCard } from '@/features/conversation/ui/requests/RequestCard.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import { BrandLockup } from '@/shared/ui/BrandLockup.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import 'antd/dist/reset.css';
const query = new URLSearchParams(location.search);
const scheme = query.get('theme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
function Preview() {
  if (query.get('view') === 'brand') {
    return (
      <main
        data-brand-preview="true"
        style={{
          width: 236,
          margin: 36,
          padding: 32,
          borderRadius: 28,
          background: 'hsl(var(--card))',
        }}
      >
        <BrandLockup />
      </main>
    );
  }
  if (query.get('view') === 'request') {
    return (
      <main
        data-request-boundary
        style={{ margin: 24, display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        <p>执行命令</p>
        <RequestCard
          row={{
            id: 'request',
            kind: 'request',
            seq: 1,
            frozen: true,
            requestType: 'permission',
            status: 'answered',
            approvalScope: 'call',
          }}
        />
        <p>后续内容</p>
      </main>
    );
  }
  return <BrandLockup />;
}
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme, 15)}>
    <Preview />
  </ConfigProvider>,
);

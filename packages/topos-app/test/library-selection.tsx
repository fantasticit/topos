import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { LibraryPane } from '@/features/library/ui/AppLibrary';
import { antdTheme } from '@/shared/theme/antd-theme';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const names = [
  'lumen/index.html',
  '产物工具改进建议.md',
  '多维表格产品架构图.png',
  '南京城市买房指南.html',
  '南京城市名片.png',
  ...Array.from({ length: 16 }, (_, i) => `资料汇总与详细说明-${i}.md`),
];
createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme, Number(query.get('size') ?? 16))}>
    <main style={{ height: '100vh', padding: 24, boxSizing: 'border-box' }}>
      <LibraryPane
        items={names.map((name, i) => ({
          id: String(i),
          name,
          workspaceId: '资料整理',
          sessionId: 's',
          kind: 'document',
          status: 'available',
          bytes: 4000,
          createdAt: 1700000000000,
          mediaType: 'text/markdown',
        }))}
        onDelete={async () => undefined}
        onAddToTask={async () => undefined}
      />
    </main>
  </ConfigProvider>,
);

import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { PptxPreview } from '@/features/library/ui/PptxPreview.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';

const PPTX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';

function base64Of(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

async function main(): Promise<void> {
  const response = await fetch('./fixtures/pptx-preview.pptx');
  if (!response.ok) {
    throw new Error(`测试演示文稿读取失败：${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.scheme = scheme;
  createRoot(document.getElementById('root')!).render(
    <ConfigProvider theme={antdTheme(scheme, 16)}>
      <main style={{ height: '100vh', minHeight: 0 }}>
        <PptxPreview name="pptx-preview.pptx" bytes={base64Of(bytes)} mediaType={PPTX_MEDIA_TYPE} />
      </main>
    </ConfigProvider>,
  );
}

void main();

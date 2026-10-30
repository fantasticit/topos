import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { PptxPreview } from '@topos/ui/shared/file-preview/ui/PptxPreview.js';
import { InlineFilePreview } from '@/features/conversation/ui/transcript/InlineFilePreview.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';

function base64Of(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 32_766) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 32_766)));
  }
  return btoa(chunks.join(''));
}

async function main(): Promise<void> {
  // `deck=embedded-font`：带一份内嵌字体（ppt/fonts/*.fntdata）的演示文稿。
  const deck =
    new URLSearchParams(location.search).get('deck') === 'embedded-font'
      ? 'pptx-embedded-font.pptx'
      : 'pptx-preview.pptx';
  const response = await fetch(`./fixtures/${deck}`);
  if (!response.ok) {
    throw new Error(`测试演示文稿读取失败：${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
  const surface = new URLSearchParams(location.search).get('surface');
  document.documentElement.dataset.scheme = scheme;
  const payload = {
    id: 'pptx',
    name: 'pptx-preview.pptx',
    mediaType: 'application/zip',
    bytes: base64Of(bytes),
  };
  let preview = (
    <PptxPreview name={payload.name} bytes={payload.bytes} mediaType={payload.mediaType} />
  );
  if (surface === 'inline') {
    preview = (
      <div style={{ width: 900 }}>
        <InlineFilePreview
          fileId={payload.id}
          name={payload.name}
          bytes={bytes.byteLength}
          onRetrieve={async () => payload}
        />
      </div>
    );
  }
  createRoot(document.getElementById('root')!).render(
    <ConfigProvider theme={antdTheme(scheme, 16)}>
      <main style={{ height: '100vh', minHeight: 0 }}>{preview}</main>
    </ConfigProvider>,
  );
}

void main();

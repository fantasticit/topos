/**
 * 「我的文件」页预览的浏览器夹具（自 App 的 rich-content / pptx 夹具迁入，硬切 C3c）。
 * `?surface=library` 渲染真实页面组件，`library-hosted` 让 HTML 走宿主短期地址，`pptx` 喂一份演示文稿。
 */
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import '@topos/ui/shared/ui/markdown.css';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createRoot } from 'react-dom/client';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';

import type { LibraryRow } from '../../../../src/surface/library/model/library-row.js';
import { LibraryPane } from '../../../../src/surface/library/ui/AppLibrary.js';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
const diagram = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="260"><rect width="720" height="260" fill="white"/><rect x="50" y="65" width="240" height="130" rx="8" fill="#e7eef7"/><rect x="430" y="65" width="240" height="130" rx="8" fill="#e7eef7"/><path d="M290 130H430" stroke="#536a85" stroke-width="3"/><text x="100" y="140" font-size="24">Input</text><text x="480" y="140" font-size="24">Output</text></svg>`;
const markSvg =
  '<svg class="mark" viewBox="0 0 96 96"><circle cx="48" cy="48" r="40" fill="#c7000b"/><foreignObject x="0" y="0" width="96" height="96"><div>label</div></foreignObject></svg>';
const libraryDocument = `<!doctype html><html><head><style>body{margin:0;padding:0}h1{font-size:32px}article{width:1280px;height:720px;background:lightgray}.mark{display:block;width:96px;height:96px}#scrollbar-override.scrollbar-override,#stylesheet-scrollbar.stylesheet-override{scrollbar-width:auto!important}#scrollbar-override.scrollbar-override::-webkit-scrollbar,#stylesheet-scrollbar.stylesheet-override::-webkit-scrollbar{display:block!important;width:16px!important}</style></head><body><article><h1>HTML preview</h1><p data-script-state="pending">Rendered document</p>${markSvg}<div id="scrollbar-override" class="scrollbar-override" style="width:120px;height:80px;overflow:auto;scrollbar-width:auto!important"><div style="height:240px"></div></div><div id="stylesheet-scrollbar" class="stylesheet-override" style="width:120px;height:80px;overflow:auto"><div style="height:240px"></div></div></article><script>document.querySelector('[data-script-state]').dataset.scriptState='executed';parent.document.body.dataset.escaped="yes"</script></body></html>`;

function base64Of(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

async function pptxRows(): Promise<{ rows: LibraryRow[]; payload: Record<string, string> }> {
  const response = await fetch('./pptx-preview.pptx');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const payload = {
    name: 'pptx-preview.pptx',
    mediaType: 'application/zip',
    bytes: base64Of(bytes),
  };
  return {
    payload,
    rows: [
      {
        id: 'pptx',
        name: payload.name,
        workspaceId: 'one',
        sessionId: 's1',
        kind: 'document',
        status: 'available',
        bytes: bytes.byteLength,
        createdAt: 1700000000000,
        mediaType: payload.mediaType,
        digest: 'pptx',
      },
    ],
  };
}

const files: LibraryRow[] = ['picture.svg', 'page.html'].map((name, index) => ({
  id: String(index),
  name,
  workspaceId: 'one',
  sessionId: 's1',
  kind: index === 0 ? 'image' : 'document',
  status: 'available',
  bytes: 1600,
  createdAt: 1700000000000,
  mediaType: index === 0 ? 'image/svg+xml' : 'text/html',
  digest: String(index),
}));

async function main(): Promise<void> {
  const surface = query.get('surface');
  const pptx = surface === 'pptx' ? await pptxRows() : undefined;
  const slowRows: LibraryRow[] = [
    {
      ...files[0]!,
      id: 'slow',
      name: 'report.docx',
      kind: 'document',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    },
  ];
  createRoot(document.getElementById('root')!).render(
    <ConfigProvider locale={zhCN} theme={antdTheme(scheme, pptx === undefined ? 14 : 16)}>
      <main
        style={{
          height: '100vh',
          padding: pptx === undefined ? 24 : 0,
          boxSizing: 'border-box',
          background: 'hsl(var(--background))',
          color: 'hsl(var(--foreground))',
        }}
      >
        {pptx === undefined ? (
          <LibraryPane
            items={surface === 'slow-preview' ? slowRows : files}
            onReveal={async () => undefined}
            onDelete={async () => undefined}
            onRetrieve={async (id) => {
              if (surface === 'slow-preview') {
                return new Promise<{ mediaType: string; bytes: string }>(() => undefined);
              }
              if (id === '0') {
                return { mediaType: 'image/svg+xml', bytes: btoa(diagram) };
              }
              return {
                mediaType: 'text/html',
                bytes: btoa(libraryDocument),
                ...(surface === 'library-hosted'
                  ? { htmlPreviewUrl: `${location.origin}/html-preview/browser-token` }
                  : {}),
              };
            }}
          />
        ) : (
          <LibraryPane
            items={pptx.rows}
            onReveal={async () => undefined}
            onDelete={async () => undefined}
            onRetrieve={async () => pptx.payload as { mediaType: string; bytes: string }}
          />
        )}
      </main>
    </ConfigProvider>,
  );
}

void main();

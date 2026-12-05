// 手工验收夹具：真实转录组件，数据与取图端口为内存替身；不等同于完整宿主验收。
import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { ThumbnailSourceProvider } from '@/features/conversation/ui/transcript/thumbnail-source.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/wallpaper-surfaces.css';
import '@/shared/theme/antd-button.css';
import '@/shared/ui/markdown.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset.scheme = scheme;
document.documentElement.dataset.bgImage = 'on';
document.body.style.cssText = 'margin:0;background:hsl(var(--background))';
const rows: GuiRow[] = [
  {
    id: 'u',
    kind: 'text',
    role: 'user',
    text: '请生成图片，并说明交付结果。',
    seq: 1,
    frozen: true,
  },
  { id: 'a', kind: 'text', text: '已准备交付结果。', seq: 2, frozen: true },
  {
    id: 'req',
    kind: 'request',
    requestType: 'permission',
    title: '确认执行',
    seq: 3,
    frozen: true,
    status: 'answered',
  },
  {
    id: 'f',
    kind: 'file',
    fileId: 'file-1',
    name: '交付图片.png',
    mediaType: 'image/png',
    bytes: 1024,
    seq: 4,
    frozen: true,
  },
  { id: 'b', kind: 'text', text: '下面补充说明。\n\n'.repeat(20), seq: 5, frozen: false },
];
const canvas = document.createElement('canvas');
canvas.width = 640;
canvas.height = 360;
const ctx = canvas.getContext('2d')!;
ctx.fillStyle = '#b8b8b8';
ctx.fillRect(0, 0, 640, 360);
const png = canvas.toDataURL().split(',')[1]!;
const thumbnail = async () => ({ state: 'ready' as const, mediaType: 'image/png', bytes: png });

function Fixture() {
  const [current, setCurrent] = useState(rows);
  useEffect(() => {
    const append = () =>
      setCurrent((all) =>
        all.map((row) =>
          row.id === 'b'
            ? { ...row, text: `${row.text}\n\n继续核对交付物，说明当前任务的实际进展。` }
            : row,
        ),
      );
    window.addEventListener('fixture-delta', append);
    return () => window.removeEventListener('fixture-delta', append);
  }, []);
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <ThumbnailSourceProvider source={thumbnail}>
        <main style={{ height: '100vh', display: 'grid', gridTemplateRows: 'minmax(0, 1fr) 72px' }}>
          <TranscriptPane
            transcript={{ rows: current, lastSeq: 5, seen: new Set() }}
            session={{
              sessionId: 'diagnose',
              workspaceId: 'workspace',
              phase: 'running',
              pendingRequests: [],
            }}
          />
          <footer style={{ padding: '20px', background: 'var(--surface-card)' }}>
            <button onClick={() => window.dispatchEvent(new Event('fixture-delta'))}>
              继续输出一段
            </button>
          </footer>
        </main>
      </ThumbnailSourceProvider>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);

import { createRoot } from 'react-dom/client';
import { ConfigProvider } from 'antd';
import { ImageFileGrid } from '@/features/conversation/ui/transcript/ImageFileGrid.js';
import { ThumbnailSourceProvider } from '@/features/conversation/ui/transcript/thumbnail-source.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { antdTheme } from '@/shared/theme/antd-theme';
import 'antd/dist/reset.css';
import '@/shared/theme/tokens.css';
import '@/shared/ui/markdown.css';
import '@/shared/theme/antd-button.css';

document.documentElement.dataset.scheme =
  new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light';

const NAMES = [
  'theme-assets/water-capybara.jpg',
  'theme-assets/tea-garden.jpg',
  'theme-assets/ran-mori.jpg',
  'shots/dashboard.png',
  'shots/timeline.png',
  'shots/report-cover.png',
  'shots/flow.png',
  'shots/palette.png',
];

/** 现画几张彩色图当缩略图用——预览页不联网，也不该往仓里塞二进制。 */
function swatch(index: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const context = canvas.getContext('2d')!;
  const hue = (index * 47) % 360;
  const gradient = context.createLinearGradient(0, 0, 640, 360);
  gradient.addColorStop(0, `hsl(${String(hue)} 62% 58%)`);
  gradient.addColorStop(1, `hsl(${String((hue + 60) % 360)} 58% 34%)`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, 640, 360);
  context.fillStyle = 'rgba(255,255,255,0.92)';
  context.font = 'bold 120px system-ui';
  context.textAlign = 'center';
  context.fillText(String(index + 1), 320, 220);
  return canvas.toDataURL('image/png').split(',')[1] ?? '';
}

const rows: readonly GuiRow[] = NAMES.map(
  (name, index) =>
    ({
      id: `file-a${String(index)}`,
      fileId: `a${String(index)}`,
      kind: 'file',
      seq: index + 1,
      name,
    }) as GuiRow,
);

function Preview() {
  const dark = new URLSearchParams(location.search).get('theme') === 'dark';
  return (
    <ConfigProvider theme={antdTheme(dark ? 'dark' : 'light')}>
      <div
        data-scheme={dark ? 'dark' : 'light'}
        style={{
          background: 'hsl(var(--background))',
          color: 'hsl(var(--foreground))',
          minHeight: '100vh',
          padding: '24px',
        }}
      >
        <h1>对话里的图片轨</h1>
        <p>合成示例：一轮产出 8 张图，轨两端各一颗翻页钮，点一格进放大层。</p>
        <div style={{ maxWidth: 760 }}>
          <ThumbnailSourceProvider
            source={async (id) => ({
              state: 'ready',
              mediaType: 'image/png',
              bytes: swatch(Number(id.replace('a', ''))),
            })}
          >
            <ImageFileGrid rows={rows} />
          </ThumbnailSourceProvider>
        </div>
      </div>
    </ConfigProvider>
  );
}
createRoot(document.getElementById('root')!).render(<Preview />);

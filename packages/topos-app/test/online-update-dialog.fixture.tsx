import 'antd/dist/reset.css';
import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';
import { OnlineUpdateDialog } from '@/features/diagnostics/ui/OnlineUpdateDialog.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/tokens.css';
import '@/shared/theme/antd-button.css';

const query = new URLSearchParams(location.search);
const scheme = query.get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
const sample = [
  '版本 0.0.9',
  '',
  '[变更详情](https://github.com/fantasticit/topos/pull/444)',
  '',
  '## 安装包',
  '',
  '- **macOS Apple Silicon**：打开 DMG，将应用拖入「应用程序」。',
  '- **Windows x64**：解压后运行应用。',
  '- 使用 `SHA256SUMS.txt` 核对下载文件。',
  '',
  '```text',
  `shasum -a 256 ${'very-long-package-name-'.repeat(80)}.dmg`,
  '```',
  '',
  ...Array.from({ length: 35 }, (_, index) => `## 更新项目 ${index + 1}\n\n保留完整发布内容。`),
].join('\n');

const notes = query.has('long')
  ? `${sample}\n\n## 命令示例\n\n\`\`\`sh\n${'shasum_'.repeat(150)}\n\`\`\`\n\n${Array.from({ length: 40 }, (_, index) => `### 更新 ${index + 1}\n\n${'发布内容。'.repeat(40)}`).join('\n\n')}`
  : sample;

createRoot(document.getElementById('root')!).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <OnlineUpdateDialog
      currentVersion="0.0.8"
      state={{
        phase: 'available',
        candidate: {
          version: '0.0.9',
          notes: query.has('empty') ? '' : notes,
          publishedAt: Date.parse('2026-11-30T10:00:00Z'),
        },
      }}
      execute={async () => undefined}
      onClose={() => undefined}
    />
  </ConfigProvider>,
);

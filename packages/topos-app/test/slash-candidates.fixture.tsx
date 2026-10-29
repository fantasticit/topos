import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { SlashPicker } from '@/features/conversation/ui/composer/SlashPicker.js';
import { slashPicks } from '@/features/launchpad/model/slash-picker.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;
document.body.style.margin = '0';
document.body.style.background = 'hsl(var(--background))';

const image = { owner: '@fixture/a', read: 'items.image', params: { id: 'alpha' }, revision: 'r1' };
const icon = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" rx="10" fill="#2563eb"/><path d="M13 24h22M24 13v22" stroke="white" stroke-width="4"/></svg>')}`;
const items = slashPicks({
  needle: '',
  experts: [],
  commands: [
    { name: 'action', summary: '执行示例动作', action: { kind: 'insert', template: '示例' } },
  ],
  extensions: [
    {
      owner: '@fixture/a',
      source: 'items',
      title: '优先候选',
      mentionKind: 'item',
      placement: 'leading',
      candidates: [
        { id: 'alpha', label: '示例候选甲', detail: '带有图像', image },
        {
          id: 'beta',
          label: '很长的示例候选名称用于检查窄窗口截断和图标位置',
          detail: '无图像时使用首字',
        },
      ],
    },
  ],
});

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main
      data-candidate-shot
      style={{
        width: 'min(100%, 760px)',
        height: 430,
        margin: '20px auto',
        padding: '290px 18px 0',
      }}
    >
      <div style={{ position: 'relative', height: 10 }}>
        <SlashPicker
          items={items}
          active={0}
          onHover={() => undefined}
          onPick={() => undefined}
          readImage={async () => icon}
        />
      </div>
      <div
        style={{
          border: '1px solid hsl(var(--border))',
          borderRadius: 10,
          padding: 14,
          color: 'hsl(var(--foreground))',
        }}
      >
        /
      </div>
    </main>
  </ConfigProvider>,
);

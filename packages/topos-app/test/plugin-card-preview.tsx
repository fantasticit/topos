import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { CapabilityPane } from '@/features/capabilities/ui/CapabilityPane.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';
import '@/shared/theme/ui-material.css';
import '@/shared/theme/native-chrome.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;

const reader = {
  key: 'acme.document-reader',
  label: '文档读取模型',
  hint: '需要解析的文档会发送至该模型配置的端点。',
  requirements: {
    anyOf: [{ purpose: 'chat' as const, inputModalities: ['image'] as const }],
  },
  profileId: 'vision-1',
};
const capabilities: CapabilityRow[] = [
  row('fixture-files', '@fixture/plugin-files', {
    pinned: '对话中的产物与“我的文件”依赖此项。',
  }),
  row('fixture-index', '@fixture/plugin-index', {
    pinned: '桌面客户端的核心能力。',
    models: [
      { ...reader, key: 'acme.indexer', label: '索引模型' },
      { ...reader, key: 'acme.organizer', label: '整理模型' },
    ],
  }),
  row('document-reader', '@acme/plugin-document-reader', { models: [reader] }),
  row('fixture-foundation', '@fixture/plugin-foundation'),
  row('fixture-roster', '@fixture/plugin-roster'),
  row('fixture-planner', '@fixture/plugin-planner', {
    title: '任务规划',
    description: '为当前任务提供结构化规划能力。',
  }),
];
const models = [
  {
    id: 'vision-1',
    channelId: 'channel-1',
    channelDisplayName: '云端渠道',
    displayName: 'deepseek-v4-flash-vision-exp',
    remoteModelId: 'deepseek-v4-flash-vision-exp',
    purpose: 'chat' as const,
    inputModalities: ['text', 'image'] as const,
    outputModalities: ['text'] as const,
    defaults: { purpose: 'chat' as const },
    references: [],
  },
];

function row(id: string, packageName: string, extra: Partial<CapabilityRow> = {}): CapabilityRow {
  return { id, packageName, enabled: true, selfEnabled: true, ...extra };
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ConfigProvider theme={antdTheme(scheme)}>
    <main style={{ padding: 32 }}>
      <CapabilityPane
        capabilities={capabilities}
        models={models}
        onSetEnabled={() => undefined}
        onSetModel={() => true}
      />
    </main>
  </ConfigProvider>,
);

if (new URLSearchParams(location.search).get('dialog') === '1') {
  window.setTimeout(() => {
    document
      .querySelector<HTMLElement>('[data-capability-model-config="document-reader"]')
      ?.click();
  }, 100);
}

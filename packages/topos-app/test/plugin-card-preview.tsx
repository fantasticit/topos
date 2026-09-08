import { ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { CapabilityPane } from '@/features/capabilities/ui/CapabilityPane.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';

const scheme = new URLSearchParams(location.search).get('scheme') === 'dark' ? 'dark' : 'light';
document.documentElement.dataset['scheme'] = scheme;

const vision = {
  key: 'topos.image-understanding',
  label: '图像理解模型',
  hint: '对话中需要识别的图片会发送至该模型配置的端点。',
  requirements: {
    anyOf: [{ purpose: 'chat' as const, inputModalities: ['image'] as const }],
  },
  profileId: 'vision-1',
};
const capabilities: CapabilityRow[] = [
  row('artifact', '@topos/plugin-artifact', {
    pinned: '对话中的产物与“我的文件”依赖此项。',
  }),
  row('memory', '@topos/plugin-memory', {
    pinned: '桌面客户端的核心能力。',
    models: [
      { ...vision, key: 'topos.memory:embedding', label: '嵌入模型' },
      { ...vision, key: 'topos.memory:organizer', label: '记忆整理模型' },
    ],
  }),
  row('image-understanding', '@topos/plugin-image-understanding', { models: [vision] }),
  row('work', '@topos/plugin-work'),
  row('team', '@topos/plugin-team'),
  row('workflow', '@topos/plugin-workflow'),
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
      .querySelector<HTMLElement>('[data-capability-model-config="image-understanding"]')
      ?.click();
  }, 100);
}

import { App as AntdApp, ConfigProvider } from 'antd';
import { createRoot } from 'react-dom/client';

import { ModelCenter } from '@/features/models/ui/ModelCenter.js';
import {
  type ListedModel,
  type ListedModelChannel,
} from '@/platform/host/contracts/model-listings.js';
import '@/shared/theme/antd-button.css';
import '@/shared/theme/antd-modal.css';
import { antdTheme } from '@/shared/theme/antd-theme.js';
import type { ColorScheme } from '@/shared/theme/theme.js';
import '@/shared/theme/tokens.css';
import 'antd/dist/reset.css';
import './gallery.css';

/**
 * 模型管理对照 UX-01 至 UX-08。数值取自 change 初稿，`onModelAction` 是假的。
 * `?state=all|backfill|empty` 选数据，`?scheme=dark` 选主题，`?width=520` 看窄窗。
 */
const params = new URLSearchParams(location.search);
const scheme = (params.get('scheme') ?? 'light') as ColorScheme;
const state = params.get('state') ?? 'all';
const width = Number(params.get('width') ?? 860);

const OPENAI: ListedModelChannel = {
  id: 'openai',
  displayName: 'OpenAI',
  providerId: 'openai',
  protocol: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  auth: 'bearer',
  apiKeySet: true,
};
const HUAWEI: ListedModelChannel = {
  ...OPENAI,
  id: 'huawei',
  displayName: '华为',
  providerId: 'custom',
  baseUrl: 'https://api.modelarts-maas.com/v2',
};
const BASE: ListedModel = {
  id: 'x',
  channelId: 'openai',
  channelDisplayName: 'OpenAI',
  displayName: 'x',
  remoteModelId: 'x',
  purpose: 'chat',
  inputModalities: ['text', 'image'],
  outputModalities: ['text'],
  defaults: { purpose: 'chat' },
  references: [],
};
const CATALOG = {
  inputModalities: 'catalog',
  contextWindow: 'catalog',
  thinking: 'catalog',
} as const;

function known(id: string, name: string, levels: readonly string[], window = 1_050_000) {
  return {
    ...BASE,
    id,
    displayName: name,
    remoteModelId: id,
    contextWindow: window,
    knowledge: {
      maxOutputTokens: 128_000,
      toolCalls: true,
      thinking: { levels },
      sources: CATALOG,
    },
  } satisfies ListedModel;
}

const LEVELS = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const LIBRARY: readonly ListedModel[] = [
  { ...known('gpt-6-sol', 'GPT-6 Sol', LEVELS), references: ['默认对话模型'] },
  known('gpt-6.1-sol', 'GPT-6.1 Sol', LEVELS.slice(1)),
  { ...known('gpt-6-luna', 'GPT-6 Luna', LEVELS), references: ['扩展功能'] },
  known('gpt-4o', 'GPT-4o', [], 128_000),
  {
    ...BASE,
    id: 'glm-5.2',
    displayName: 'glm-5.2',
    remoteModelId: 'glm-5.2',
    channelId: 'huawei',
    channelDisplayName: '华为',
    inputModalities: ['text'],
    contextWindow: 1_000_000,
    knowledge: {
      maxOutputTokens: 131_072,
      toolCalls: true,
      thinking: { levels: ['high', 'max'], toggle: true },
      sources: {
        contextWindow: 'canonical',
        maxOutputTokens: 'canonical',
        thinking: 'canonical',
        toolCalls: 'canonical',
        inputModalities: 'canonical',
      },
    },
  },
  {
    ...BASE,
    id: 'a-very-long-gateway-prefix/organization/extremely-long-remote-model-identifier-v2',
    displayName:
      'a-very-long-gateway-prefix/organization/extremely-long-remote-model-identifier-v2',
    remoteModelId: 'long',
    channelId: 'huawei',
    channelDisplayName: '华为',
    inputModalities: ['text'],
  },
  {
    ...BASE,
    id: 'embed',
    displayName: 'text-embedding-3-small',
    remoteModelId: 'text-embedding-3-small',
    purpose: 'embedding',
    defaults: { purpose: 'embedding' },
    contextWindow: 8191,
    inputModalities: ['text'],
    knowledge: { dimensions: 1536, sources: { dimensions: 'catalog', inputModalities: 'catalog' } },
  },
  { ...BASE, id: 'tts', displayName: 'tts-1', purpose: 'speech', defaults: { purpose: 'speech' } },
];
const BACKFILL: readonly ListedModel[] = [
  {
    ...BASE,
    id: 'tts-1-hd-1106',
    displayName: 'tts-1-hd-1106',
    inputModalities: ['text'],
    suggestion: { purpose: 'speech', sources: { purpose: 'name' } },
  },
  {
    ...BASE,
    id: 'chatgpt-image-latest',
    displayName: 'chatgpt-image-latest',
    suggestion: { purpose: 'embedding', sources: { purpose: 'catalog' } },
  },
  {
    ...BASE,
    id: 'gpt-6-sol',
    displayName: 'gpt-6-sol',
    inputModalities: ['text'],
    references: ['默认对话模型'],
    suggestion: {
      contextWindow: 1_050_000,
      inputModalities: ['text', 'image'],
      sources: { contextWindow: 'catalog', inputModalities: 'catalog' },
    },
  },
  {
    ...BASE,
    id: 'glm-5.1',
    displayName: 'glm-5.1',
    channelId: 'huawei',
    channelDisplayName: '华为',
    inputModalities: ['text'],
    suggestion: { contextWindow: 200_000, sources: { contextWindow: 'canonical' } },
  },
];

const CANDIDATES = [
  {
    id: 'gpt-6.1-terra',
    displayName: 'GPT-6.1 Terra',
    kind: 'chat',
    purpose: 'chat',
    hasConsumer: true,
    configuredCount: 0,
    contextWindow: 1_050_000,
    maxOutputTokens: 128_000,
    inputModalities: ['text', 'image'],
    thinking: { levels: LEVELS },
    releaseDate: '2026-10-26',
    sources: CATALOG,
  },
  {
    id: 'gpt-6-luna',
    displayName: 'GPT-6 Luna',
    kind: 'chat',
    purpose: 'chat',
    hasConsumer: true,
    configuredCount: 1,
    contextWindow: 1_050_000,
    maxOutputTokens: 128_000,
    inputModalities: ['text', 'image'],
    thinking: { levels: LEVELS },
    releaseDate: '2026-09-22',
    sources: CATALOG,
  },
  {
    id: 'text-embedding-3-small',
    kind: 'embedding',
    purpose: 'embedding',
    hasConsumer: true,
    configuredCount: 0,
    dimensions: 1536,
    contextWindow: 8191,
    inputModalities: ['text'],
    sources: { dimensions: 'catalog', inputModalities: 'catalog' },
  },
  { id: 'openpangu-2.0-pro', kind: 'unknown', hasConsumer: true, configuredCount: 0, sources: {} },
  {
    id: 'gpt-realtime-2.1',
    displayName: 'GPT-Realtime-2.1',
    kind: 'realtime',
    purpose: 'realtime',
    hasConsumer: false,
    configuredCount: 0,
    contextWindow: 128_000,
    maxOutputTokens: 32_000,
    inputModalities: ['text', 'audio', 'image'],
    sources: CATALOG,
  },
];

async function onModelAction(method: string): Promise<unknown> {
  if (method === 'model.knowledge.status') {
    return { version: '2026-10-30', updatedAt: '2026-10-30T14:02:00Z', autoUpdate: true };
  }
  if (method === 'model.catalog.list' || method === 'model.catalog.probe') {
    return { entries: CANDIDATES, catalogVersion: '2026-10-30' };
  }
  return {};
}

function preview(): readonly ListedModel[] {
  if (state === 'empty') {
    return [];
  }
  return state === 'backfill' ? BACKFILL : LIBRARY;
}

function Preview() {
  document.documentElement.dataset.scheme = scheme;
  return (
    <ConfigProvider theme={antdTheme(scheme)}>
      <AntdApp>
        <div className="scope" data-scheme={scheme} style={{ minHeight: '100vh', padding: 24 }}>
          <div style={{ width }}>
            <ModelCenter
              models={preview()}
              channels={state === 'empty' ? [] : [OPENAI, HUAWEI]}
              currentModelId={state === 'empty' ? null : 'gpt-6-sol'}
              onModelAction={onModelAction}
            />
          </div>
        </div>
      </AntdApp>
    </ConfigProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);

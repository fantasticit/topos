export interface ModelProvider {
  readonly id: string;
  readonly name: string;
  readonly group: 'api' | 'other';
  readonly baseUrl: string;
  readonly docsUrl?: string;
}

/**
 * 界面侧的端点预设。**不是 core 的资产**：core 只认
 * `{ id, displayName, baseUrl, model, fillUsage }`，提供商只负责把表单填满。
 */
export const MODEL_PROVIDERS: readonly ModelProvider[] = [
  {
    id: 'ollama',
    name: 'Ollama 本地 / Ollama',
    group: 'api',
    baseUrl: 'http://127.0.0.1:11434/v1',
    docsUrl: 'https://github.com/ollama/ollama',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    group: 'api',
    baseUrl: 'https://api.openai.com/v1',
    docsUrl: 'https://platform.openai.com/docs',
  },
  {
    id: 'deepseek',
    name: '深度求索 / DeepSeek',
    group: 'api',
    baseUrl: 'https://api.deepseek.com/v1',
    docsUrl: 'https://api-docs.deepseek.com',
  },
  {
    id: 'zhipu',
    name: '智谱开放平台 / GLM API',
    group: 'api',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    docsUrl: 'https://open.bigmodel.cn/dev/api',
  },
  {
    id: 'moonshot',
    name: 'Kimi 中国版 / Kimi China',
    group: 'api',
    baseUrl: 'https://api.moonshot.cn/v1',
    docsUrl: 'https://platform.moonshot.cn/docs',
  },
  {
    id: 'custom',
    name: '自定义 / Custom',
    group: 'other',
    baseUrl: '',
  },
];

export const DEFAULT_PROVIDER_ID = 'ollama';

/**
 * 配置文件名**取自协议层**，不在这里另抄一份。
 *
 * 抄一份的下场：core 改了键名，运行时读的是新的、界面上显示的还是旧的，
 * 用户照着界面去找会扑空，而没有任何地方会报错。
 */
export { SYSTEM_CONFIG_KEY as MODEL_CONFIG_KEY } from '@topos/core/protocol';

export function providerOf(id: string): ModelProvider {
  return MODEL_PROVIDERS.find((provider) => provider.id === id) ?? customProvider();
}

export function providerGroups(): readonly {
  readonly label: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}[] {
  return [
    {
      label: '自定义 API',
      options: MODEL_PROVIDERS.filter((provider) => provider.group === 'api').map(asOption),
    },
    {
      label: '其他',
      options: MODEL_PROVIDERS.filter((provider) => provider.group === 'other').map(asOption),
    },
  ];
}

export function profileDraftOf(input: {
  readonly providerId: string;
  readonly model: string;
  readonly apiKey: string;
  readonly baseUrl?: string;
}): {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly fillUsage: readonly string[];
  readonly apiKey: string;
} {
  const provider = providerOf(input.providerId);
  const model = input.model.trim();
  const baseUrl = provider.id === 'custom' ? (input.baseUrl ?? '').trim() : provider.baseUrl;
  return {
    id: `${provider.id}-${slug(model)}`,
    displayName: `${shortName(provider)} / ${model}`,
    baseUrl,
    model,
    fillUsage: [],
    apiKey: input.apiKey,
  };
}

function asOption(provider: ModelProvider): { readonly value: string; readonly label: string } {
  return { value: provider.id, label: provider.name };
}

function customProvider(): ModelProvider {
  return (
    MODEL_PROVIDERS[MODEL_PROVIDERS.length - 1] ?? {
      id: 'custom',
      name: '自定义 / Custom',
      group: 'other',
      baseUrl: '',
    }
  );
}

function shortName(provider: ModelProvider): string {
  const [head] = provider.name.split(' / ');
  return head ?? provider.name;
}

function slug(value: string): string {
  const next = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return next === '' ? 'model' : next;
}

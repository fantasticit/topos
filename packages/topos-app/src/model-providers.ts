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

/**
 * 端点地址哪里不对；合法就返回 `undefined`。
 *
 * **拦在保存那一刻**。此前保存按钮只判 `baseUrl === ''`，于是 `api.example`、
 * `127.0.0.1:1234`、`/v1` 这类非空但解析不了的写法一路存进配置，直到第一次真的
 * 发请求才炸——而那时用户看到的是一条光秃秃的 `Invalid URL`，不说是哪个字段、
 * 哪个档案、期望长什么样。实测原话就是那条红条。
 *
 * 传输层那一侧（`@topos/core` 的 `requireConfig`）有同一道判定。**两处不算漂移**：
 * 它们的出路不同——这里是禁用保存按钮，那里是拒绝装配（拦的是"已经存进去的坏配置"，
 * 包括手改配置文件与旧版本留下的）。要漂移的是"什么算合法"，因此两边的判据逐字相同：
 * 解析得出、且协议是 http 或 https。协议也要判：`ftp://` / `file://` 过得了
 * `new URL`，但 SDK 根本不会走那些协议，放过去只是把同一个失败推到更远的地方。
 *
 * 返回**哪里不对**而不是真假：只回真假的话，界面能说的只有"地址不对"，
 * 而用户要的是"少了协议头"。
 */
export function baseUrlProblemOf(value: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return '无法解析该地址，请补上协议头（形如 http://127.0.0.1:11434/v1）';
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    ? undefined
    : `协议为 ${parsed.protocol}，该接口仅支持 http 或 https`;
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

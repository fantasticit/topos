import { ANTHROPIC_PRESETS, PROVIDER_KEY_URLS } from './model-provider-presets.js';

export interface ModelProvider {
  readonly id: string;
  readonly name: string;
  /** 添加流程卡片上的第二行。 */
  readonly note?: string;
  readonly group: 'api' | 'other';
  readonly local?: boolean;
  readonly description?: string;
  readonly baseUrl: string;
  readonly docsUrl?: string;
  /**
   * 图标资产 id：缺省同 `id`；同一厂商的另一形状预设复用厂商图标；
   * `null` 表示没有许可图标资产，显示名称首字。
   */
  readonly logo?: string | null;
  /** 「获取 API 密钥」打开的控制台页；没有核实过的预设不给。 */
  readonly keyUrl?: string;
  /** 线上形状；缺省 OpenAI 兼容。 */
  readonly protocol?: 'anthropic-messages';
  /** 仅 Messages 形状：凭证放哪个请求头，缺省 `x-api-key`。 */
  readonly credentialHeader?: 'authorization';
  /** 端点不提供模型目录时，用来探测的模型 id（取自厂商文档）。 */
  readonly models?: readonly string[];
  /** 本机客户端的检测结果；缺席表示尚未取回。 */
  readonly installed?: boolean;
  /** 本机客户端是否已登录；缺席表示无法从文件与环境判断。 */
  readonly signedIn?: boolean;
}

/**
 * 界面侧的端点预设。**不是 core 的资产**：core 只认
 * `{ id, displayName, baseUrl, model, fillUsage }`，提供商只负责把表单填满。
 */
const OPENAI_COMPATIBLE_PRESETS: readonly ModelProvider[] = [
  {
    id: 'ollama',
    name: 'Ollama 本地 / Ollama',
    note: '本机模型',
    group: 'api',
    baseUrl: 'http://127.0.0.1:11434/v1',
    docsUrl: 'https://github.com/ollama/ollama',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    note: 'GPT 系列',
    group: 'api',
    baseUrl: 'https://api.openai.com/v1',
    docsUrl: 'https://platform.openai.com/docs',
  },
  {
    id: 'deepseek',
    name: '深度求索 / DeepSeek',
    note: 'DeepSeek',
    group: 'api',
    baseUrl: 'https://api.deepseek.com/v1',
    docsUrl: 'https://api-docs.deepseek.com',
  },
  {
    id: 'zhipu',
    name: '智谱开放平台 / GLM API',
    note: 'GLM',
    group: 'api',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    docsUrl: 'https://open.bigmodel.cn/dev/api',
  },
  {
    id: 'moonshot',
    name: 'Kimi 中国版 / Kimi China',
    note: '月之暗面',
    group: 'api',
    baseUrl: 'https://api.moonshot.cn/v1',
    docsUrl: 'https://platform.moonshot.cn/docs',
  },
  {
    id: 'dashscope',
    name: '阿里云百炼 / DashScope',
    note: '通义千问',
    group: 'api',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  },
  {
    id: 'volcengine',
    name: '火山方舟 / Ark',
    note: '豆包',
    group: 'api',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  },
  {
    id: 'siliconflow',
    name: '硅基流动 / SiliconFlow',
    note: 'SiliconFlow',
    group: 'api',
    baseUrl: 'https://api.siliconflow.cn/v1',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    note: '聚合服务',
    group: 'api',
    baseUrl: 'https://openrouter.ai/api/v1',
  },
];

const CUSTOM_PRESET: ModelProvider = {
  id: 'custom',
  name: '自定义 / Custom',
  group: 'other',
  baseUrl: '',
};

/** 自定义固定排在最后（`customProvider` 依赖这一点）。 */
export const MODEL_PROVIDERS: readonly ModelProvider[] = [
  ...OPENAI_COMPATIBLE_PRESETS.map((one) => {
    const keyUrl = PROVIDER_KEY_URLS[one.id];
    return keyUrl === undefined ? one : { ...one, keyUrl };
  }),
  ...ANTHROPIC_PRESETS,
  CUSTOM_PRESET,
];

/** 来源图标用哪份资产；`null` 表示没有许可图标。未知 id（插件、旧来源）原样返回。 */
export function logoIdOf(id: string): string | null {
  const logo = MODEL_PROVIDERS.find((one) => one.id === id)?.logo;
  return logo === undefined ? id : logo;
}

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

/** 提供商的短名：列表、卡片与默认连接名共用，不带「/ 英文名」后缀。 */
export function providerShortName(provider: ModelProvider): string {
  return provider.name.split(' / ')[0] ?? provider.name;
}

/** 添加流程里可直接选的预设：有固定地址的那些，自定义走单独入口。 */
export function presetProviders(): readonly ModelProvider[] {
  return MODEL_PROVIDERS.filter((provider) => provider.baseUrl !== '');
}

export function authOfProvider(providerId: string): 'bearer' | 'none' {
  return providerId === 'ollama' ? 'none' : 'bearer';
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
      options: MODEL_PROVIDERS.filter(
        (provider) => provider.group === 'other' && provider.local !== true,
      ).map(asOption),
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

export function localProvidersOf(raw: unknown): readonly ModelProvider[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((value: unknown) => {
    if (typeof value !== 'object' || value === null) {
      return [];
    }
    const { id, name, description, installed, signedIn } = value as Record<string, unknown>;
    return typeof id === 'string' && typeof name === 'string' && typeof description === 'string'
      ? [
          {
            id,
            name,
            description,
            note: '本机客户端',
            group: 'other' as const,
            baseUrl: '',
            local: true,
            ...(typeof installed === 'boolean' ? { installed } : {}),
            ...(typeof signedIn === 'boolean' ? { signedIn } : {}),
          },
        ]
      : [];
  });
}

/** 本机客户端的就绪程度：已装且已登录 → 已装 → 未知 → 未装。排序与卡片状态共用这一处。 */
export function localReadinessOf(
  provider: ModelProvider,
): 'ready' | 'signed-out' | 'unknown' | 'missing' {
  if (provider.installed === false) {
    return 'missing';
  }
  if (provider.installed === true && provider.signedIn === true) {
    return 'ready';
  }
  if (provider.installed === true && provider.signedIn === false) {
    return 'signed-out';
  }
  return 'unknown';
}

const READINESS_ORDER = ['ready', 'unknown', 'signed-out', 'missing'] as const;

/** 本机客户端按检测结果排序：就绪的置前、未安装的排最后；同档保持原顺序。 */
export function byLocalReadiness(providers: readonly ModelProvider[]): readonly ModelProvider[] {
  return providers
    .map((one, index) => ({ one, index, rank: READINESS_ORDER.indexOf(localReadinessOf(one)) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ one }) => one);
}

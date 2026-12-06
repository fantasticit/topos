import type { ModelProvider } from './model-providers.js';

/*
 * 地址、模型、凭证放法与密钥页逐条取自厂商官方文档；核实记录（URL 与日期）见
 * openspec/changes/topos-usability-gap/research/presets-verified.md。没核实过的不写。
 */

/** Anthropic Messages 形状的预设：官方接口与国内主流 Coding Plan。 */
export const ANTHROPIC_PRESETS: readonly ModelProvider[] = [
  {
    id: 'anthropic',
    logo: null,
    name: 'Anthropic / Claude',
    note: 'Claude',
    group: 'api',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    keyUrl: 'https://platform.claude.com/keys/api-keys',
    models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
  },
  {
    id: 'deepseek-anthropic',
    logo: 'deepseek',
    name: '深度求索 / DeepSeek',
    note: 'Anthropic Messages',
    group: 'api',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.deepseek.com/anthropic',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    models: ['deepseek-v4-pro', 'deepseek-flash'],
  },
  {
    id: 'zhipu-coding-plan',
    logo: 'zhipu',
    name: '智谱 / GLM Coding Plan',
    note: 'GLM Coding Plan',
    group: 'api',
    protocol: 'anthropic-messages',
    credentialHeader: 'authorization',
    baseUrl: 'https://open.bigmodel.cn/api/anthropic',
    keyUrl: 'https://bigmodel.cn/apikey/coding-plan-per',
    models: ['glm-5.4', 'glm-5.3-flash'],
  },
  {
    id: 'moonshot-anthropic',
    logo: 'moonshot',
    name: 'Kimi 中国版 / Kimi China',
    note: 'Anthropic Messages',
    group: 'api',
    protocol: 'anthropic-messages',
    credentialHeader: 'authorization',
    baseUrl: 'https://api.moonshot.cn/anthropic',
    keyUrl: 'https://platform.kimi.com/console/api-keys',
    models: ['kimi-k3'],
  },
  {
    id: 'dashscope-coding-plan',
    logo: 'dashscope',
    name: '阿里云百炼 / Coding Plan',
    note: 'Coding Plan',
    group: 'api',
    protocol: 'anthropic-messages',
    credentialHeader: 'authorization',
    baseUrl: 'https://coding.dashscope.aliyuncs.com/apps/anthropic',
    keyUrl: 'https://bailian.console.aliyun.com/cn-beijing/subscription/coding-plan',
    models: ['qwen3.7-plus', 'qwen3.6-plus'],
  },
  {
    id: 'minimax-anthropic',
    logo: null,
    name: 'MiniMax',
    note: 'MiniMax',
    group: 'api',
    protocol: 'anthropic-messages',
    credentialHeader: 'authorization',
    baseUrl: 'https://api.minimax.cn/anthropic',
    keyUrl: 'https://platform.minimax.cn/console/plan',
    models: ['MiniMax-M4'],
  },
  {
    id: 'volcengine-coding-plan',
    logo: 'volcengine',
    name: '火山方舟 / Coding Plan',
    note: 'Coding Plan',
    group: 'api',
    protocol: 'anthropic-messages',
    credentialHeader: 'authorization',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/coding',
    keyUrl: 'https://ark.volcengine.com/region:cn-beijing/apikey',
    models: ['ark-code-latest'],
  },
];

/** 既有 OpenAI 兼容预设的密钥页。 */
export const PROVIDER_KEY_URLS: Readonly<Record<string, string>> = {
  openai: 'https://platform.openai.com/api-keys',
  deepseek: 'https://platform.deepseek.com/api_keys',
  zhipu: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
  moonshot: 'https://platform.kimi.com/console/api-keys',
  dashscope: 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key',
  volcengine: 'https://ark.volcengine.com/region:cn-beijing/apikey',
  siliconflow: 'https://cloud.siliconflow.cn/account/ak',
  openrouter: 'https://openrouter.ai/keys',
};

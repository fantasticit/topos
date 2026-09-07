import type { ThinkingConfig, ThinkingOption, ThinkingRequest } from '../protocol/thinking.js';

export type { ThinkingConfig, ThinkingOption, ThinkingRequest } from '../protocol/thinking.js';

const TOGGLE_MAPPINGS = ['thinking.type', 'enable_thinking'];
const LEVEL_MAPPINGS = [
  'reasoning_effort',
  'thinking.type+reasoning_effort',
  'enable_thinking+reasoning_effort',
];

function invalid(): never {
  throw new TypeError('思考配置无效。请在「设置 → 模型」中检查可选档位、默认选项与参数映射。');
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalid();
  }
  return value as Record<string, unknown>;
}

function optionOf(raw: unknown): ThinkingOption {
  const item = record(raw);
  if (
    typeof item.value !== 'string' ||
    item.value.trim() !== item.value ||
    item.value === '' ||
    typeof item.enabled !== 'boolean' ||
    (item.label !== undefined && (typeof item.label !== 'string' || item.label.trim() === '')) ||
    (item.off !== undefined && typeof item.off !== 'boolean') ||
    (item.value === 'none' && item.off !== true && item.label === undefined)
  ) {
    return invalid();
  }
  return {
    value: item.value,
    enabled: item.enabled,
    ...(item.label === undefined ? {} : { label: item.label as string }),
    ...(item.off === undefined ? {} : { off: item.off as boolean }),
  };
}

/** 边界解析只保留支持的字段；不把服务返回的任意 none 翻译为关闭。 */
export function validateThinking(raw: unknown): ThinkingConfig {
  const config = record(raw);
  if (config.kind === 'fixed') {
    return { kind: 'fixed' };
  }
  if (typeof config.mapping !== 'string' || typeof config.defaultValue !== 'string') {
    return invalid();
  }
  if (config.kind === 'toggle') {
    if (
      !TOGGLE_MAPPINGS.includes(config.mapping) ||
      !['enabled', 'disabled'].includes(config.defaultValue)
    ) {
      return invalid();
    }
    return {
      kind: 'toggle',
      mapping: config.mapping as 'thinking.type' | 'enable_thinking',
      defaultValue: config.defaultValue,
    };
  }
  if (
    config.kind !== 'levels' ||
    !LEVEL_MAPPINGS.includes(config.mapping) ||
    !Array.isArray(config.options)
  ) {
    return invalid();
  }
  const options = config.options.map(optionOf);
  if (
    new Set(options.map((option) => option.value)).size !== options.length ||
    !options.some((option) => option.enabled && option.value === config.defaultValue)
  ) {
    return invalid();
  }
  return {
    kind: 'levels',
    mapping: config.mapping as Extract<ThinkingConfig, { kind: 'levels' }>['mapping'],
    defaultValue: config.defaultValue,
    options,
  };
}

export function thinkingOptions(config: ThinkingConfig | undefined): readonly ThinkingOption[] {
  if (config?.kind === 'toggle') {
    return [
      { value: 'enabled', label: '开启思考', enabled: true },
      { value: 'disabled', label: '关闭思考', enabled: true, off: true },
    ];
  }
  return config?.kind === 'levels' ? config.options.filter((option) => option.enabled) : [];
}

export function thinkingLabel(option: ThinkingOption): string {
  return option.off === true ? '关闭思考' : (option.label ?? option.value);
}

export function resolveThinking(
  config: ThinkingConfig | undefined,
  selected?: string,
): ThinkingRequest | undefined {
  if (config === undefined || config.kind === 'fixed') {
    return selected === undefined ? undefined : invalid();
  }
  const valid = validateThinking(config);
  if (valid.kind === 'fixed') {
    return undefined;
  }
  const value = selected ?? valid.defaultValue;
  const option = thinkingOptions(valid).find((item) => item.value === value);
  if (option === undefined) {
    throw new Error('所选思考选项已不可用。请重新选择思考选项后发送。');
  }
  if (valid.kind === 'toggle') {
    return { toggle: { parameter: valid.mapping, enabled: value === 'enabled' } };
  }
  if (valid.mapping === 'reasoning_effort') {
    return { effort: value };
  }
  return {
    toggle: {
      parameter:
        valid.mapping === 'thinking.type+reasoning_effort' ? 'thinking.type' : 'enable_thinking',
      enabled: option.off !== true,
    },
    ...(option.off === true ? {} : { effort: value }),
  };
}

export function replaysReasoning(request: ThinkingRequest | undefined): boolean {
  return request?.toggle?.parameter === 'thinking.type' && request.toggle.enabled;
}

export function thinkingParameters(request: ThinkingRequest | undefined): Record<string, unknown> {
  const toggle = request?.toggle;
  const effort = request?.effort === undefined ? {} : { reasoning_effort: request.effort };
  if (toggle === undefined) {
    return effort;
  }
  const toggleParameters =
    toggle.parameter === 'enable_thinking'
      ? { enable_thinking: toggle.enabled }
      : { thinking: { type: toggle.enabled ? 'enabled' : 'disabled' } };
  return { ...effort, ...toggleParameters };
}

import type { ThinkingConfig, ThinkingOption } from '@topos/core/thinking';

export type LevelThinking = Extract<ThinkingConfig, { kind: 'levels' }>;
export const THINKING_PRESETS: readonly ThinkingOption[] = [
  { value: 'none', off: true, enabled: false },
  ...['minimal', 'low', 'medium', 'high', 'xhigh', 'max'].map((value) => ({
    value,
    enabled: false,
  })),
];

export function newThinkingConfig(kind: ThinkingConfig['kind']): ThinkingConfig {
  if (kind === 'fixed') {
    return { kind };
  }
  return kind === 'toggle'
    ? { kind, mapping: 'thinking.type', defaultValue: '' }
    : { kind, mapping: 'reasoning_effort', defaultValue: '', options: [] };
}

export function setThinkingOption(config: LevelThinking, option: ThinkingOption): LevelThinking {
  const exists = config.options.some((item) => item.value === option.value);
  return {
    ...config,
    options: exists
      ? config.options.map((item) => (item.value === option.value ? option : item))
      : [...config.options, option],
  };
}

export function saveCustomThinking(
  config: LevelThinking,
  value: string,
  label: string,
  editing?: string,
): LevelThinking {
  const trimmed = value.trim();
  if (trimmed === '') {
    throw new Error('请输入参数值。');
  }
  if (
    THINKING_PRESETS.some((item) => item.value === trimmed) ||
    config.options.some((item) => item.value === trimmed && item.value !== editing)
  ) {
    throw new Error('参数值已存在，请使用现有选项或输入其他值。');
  }
  const previous = config.options.find((item) => item.value === editing);
  const option = {
    value: trimmed,
    enabled: previous?.enabled ?? true,
    ...(label.trim() === '' ? {} : { label: label.trim() }),
  };
  return {
    ...config,
    options:
      editing === undefined
        ? [...config.options, option]
        : config.options.map((item) => (item.value === editing ? option : item)),
    defaultValue:
      editing !== undefined && config.defaultValue === editing ? trimmed : config.defaultValue,
  };
}

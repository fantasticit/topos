import type { ModelFacts, ModelThinkingFacts, SuggestedThinking } from './types.js';

type ToggleMapping = 'thinking.type' | 'enable_thinking';

/** 开关走哪个请求参数，只有这几家是确定的；其余一律不生成配置。 */
function toggleMappingOf(providerId: string | undefined): ToggleMapping | undefined {
  if (providerId === undefined) {
    return undefined;
  }
  if (providerId.startsWith('alibaba')) {
    return 'enable_thinking';
  }
  return ['deepseek', 'zai', 'zhipuai', 'moonshotai', 'moonshotai-cn'].includes(providerId)
    ? 'thinking.type'
    : undefined;
}

const LEVEL_LABELS: Readonly<Record<string, string>> = {
  minimal: '最低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '很高',
  max: '最高',
};

function levelOption(value: string): {
  readonly value: string;
  readonly label?: string;
  readonly enabled: boolean;
  readonly off?: boolean;
} {
  if (value === 'none') {
    return { value, label: '关闭', enabled: false, off: true };
  }
  const label = LEVEL_LABELS[value];
  return { value, enabled: true, ...(label === undefined ? {} : { label }) };
}

function defaultLevel(levels: readonly string[]): string | undefined {
  const usable = levels.filter((level) => level !== 'none');
  return usable.includes('high') ? 'high' : usable[Math.floor((usable.length - 1) / 2)];
}

function levelsConfig(
  levels: readonly string[],
  toggle: ToggleMapping | undefined,
  wantsToggle: boolean,
): SuggestedThinking | undefined {
  const defaultValue = defaultLevel(levels);
  if (defaultValue === undefined || (wantsToggle && toggle === undefined)) {
    return undefined;
  }
  const options = levels.map(levelOption);
  const closable = wantsToggle && !levels.includes('none');
  return {
    kind: 'levels',
    mapping: toggle === undefined ? 'reasoning_effort' : `${toggle}+reasoning_effort`,
    defaultValue,
    options: closable
      ? [{ value: 'off', label: '关闭', enabled: false, off: true }, ...options]
      : options,
  };
}

function configOf(
  thinking: ModelThinkingFacts,
  providerId: string | undefined,
): SuggestedThinking | undefined {
  const toggle = thinking.toggle === true ? toggleMappingOf(providerId) : undefined;
  if (thinking.levels !== undefined && thinking.levels.length > 0) {
    return levelsConfig(thinking.levels, toggle, thinking.toggle === true);
  }
  return toggle === undefined
    ? undefined
    : { kind: 'toggle', mapping: toggle, defaultValue: 'enabled' };
}

/**
 * 只在资料来自提供商精确命中时才生成配置：`ThinkingConfig` 进真实请求，错了就是 400。
 * 跨提供商的能力只说明「模型支持」，不说明这个端点接受同一组参数。
 */
export function suggestThinking(
  facts: ModelFacts,
  providerId: string | undefined,
): SuggestedThinking | undefined {
  if (facts.sources.thinking !== 'catalog' || facts.thinking === undefined) {
    return undefined;
  }
  return configOf(facts.thinking, providerId);
}

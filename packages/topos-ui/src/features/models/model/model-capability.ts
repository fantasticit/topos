import {
  type ListedModel,
  type ModelFactSource,
  type ModelModality,
  type ModelThinkingFacts,
} from '../../../platform/host/contracts/model-listings.js';

/** 推断值的统一前缀。列表、抽屉与输入框菜单读同一个判据。 */
export const ESTIMATE_PREFIX = '≈';

const THINKING_LEVEL_LABELS: Readonly<Record<string, string>> = {
  none: '关闭',
  off: '关闭',
  minimal: '最低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
};

const MODALITY_LABELS: Readonly<Record<ModelModality, string>> = {
  text: '文本',
  image: '图像',
  audio: '音频',
  video: '视频',
};

export function modalityLabel(modality: ModelModality): string {
  return MODALITY_LABELS[modality];
}

/**
 * token 数的短写法：`1,050,000 → 1.05M`，`128,000 → 128K`。这里只回答量级，
 * 精确值在详情抽屉里。
 */
export function formatTokenCount(value: number): string {
  if (value >= 1_000_000) {
    return `${trimmed(value / 1_000_000)}M`;
  }
  if (value >= 1_000) {
    return `${Math.round(value / 1_000)}K`;
  }
  return String(value);
}

function trimmed(value: number): string {
  return value.toFixed(2).replace(/\.?0+$/, '');
}

function levelLabel(level: string): string {
  return THINKING_LEVEL_LABELS[level] ?? level;
}

/** 档位摘要：三档以内逐个列出，再多就写首尾，关闭档单独放最前。 */
export function thinkingLevelsLabel(levels: readonly string[]): string {
  const isOff = (level: string) => level === 'none' || level === 'off';
  const graded = levels.filter((level) => !isOff(level)).map(levelLabel);
  const prefix = levels.some(isOff) ? ['关闭'] : [];
  if (graded.length <= 3) {
    return [...prefix, ...graded].join(' · ');
  }
  return [...prefix, `${graded[0]} → ${graded[graded.length - 1]}`].join(' · ');
}

export function isEstimated(source: ModelFactSource | undefined): boolean {
  return source === 'canonical';
}

/**
 * 思考能力的三态，判据只有这一处：`thinking` 在场即支持（`{}` 是支持但不知档位）；
 * `thinking` 缺席而 `sources.thinking` 在场是资料明确说不支持；两者都缺席是未知。
 */
export type ThinkingSupport = 'supported' | 'unsupported' | 'unknown';

export function thinkingSupport(
  facts: ModelThinkingFacts | undefined,
  source: ModelFactSource | undefined,
): ThinkingSupport {
  if (facts !== undefined) {
    return 'supported';
  }
  return source === undefined ? 'unknown' : 'unsupported';
}

export function thinkingFactsLabel(facts: ModelThinkingFacts): string {
  return (facts.levels?.length ?? 0) > 0 ? thinkingLevelsLabel(facts.levels ?? []) : '支持';
}

/**
 * 列表「思考」一格写什么。**只有这一处判**，列表、窄窗与详情都读它。
 *
 * 配置里有思考设置但没有资料的存量模型写「已配置」。
 */
export function thinkingLabel(model: ListedModel): string {
  const facts = model.knowledge?.thinking;
  const source = model.knowledge?.sources.thinking;
  if (facts !== undefined) {
    return `${isEstimated(source) ? ESTIMATE_PREFIX : ''}${thinkingFactsLabel(facts)}`;
  }
  if (model.thinking !== undefined && model.thinking.kind !== 'fixed') {
    return '已配置';
  }
  return thinkingSupport(facts, source) === 'unsupported' ? '不支持' : '—';
}

export function modelThinks(model: ListedModel): boolean {
  return (
    model.knowledge?.thinking !== undefined ||
    (model.thinking !== undefined && model.thinking.kind !== 'fixed')
  );
}

/** 有上下文就给数字，否则明确说未知；输入框菜单用它，不用 `—`。 */
export function composerCapabilityLabel(model: ListedModel): string {
  const window = model.contextWindow;
  const estimated = isEstimated(model.knowledge?.sources.contextWindow);
  const capacity =
    window === undefined
      ? '上下文未知'
      : `${estimated ? ESTIMATE_PREFIX : ''}${formatTokenCount(window)}`;
  return modelThinks(model) ? `${capacity} · 思考` : capacity;
}

/**
 * 「可接收」一格：文本之外接收什么。
 *
 * 没有资料时写 `—` 而不是把存量配置里的 `text` 当事实——迁移来的模型几乎都默认是 `text`，
 * 那正是这次要修的「看不出能做什么」。
 */
export function inputModalitiesLabel(model: ListedModel): string {
  const extra = model.inputModalities.filter((modality) => modality !== 'text');
  if (extra.length > 0) {
    return extra.map(modalityLabel).join(' · ');
  }
  return model.knowledge?.sources.inputModalities === undefined ? '—' : '文本';
}

/** 嵌入模型的第二行：资料里的 `contextWindow` 对它是单次输入上限，不是对话窗口。 */
export function embeddingDetailLabel(
  dimensions: number | undefined,
  inputLimit: number | undefined,
): string | undefined {
  const parts = [
    dimensions === undefined ? undefined : `${dimensions} 维`,
    inputLimit === undefined ? undefined : `${formatTokenCount(inputLimit)} 输入`,
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(' · ');
}

import type { ContextConfig } from './runtime.js';

/** 假定窗口只能驱动提醒；它不是模型能力的声明。 */
export const ASSUMED_CONTEXT_WINDOW = 1_000_000;

/** 兼容 CLI 既有正整数解析；宿主只透传原始环境，不解释此插件的配置键。 */
export function contextWindowFromEnvironment(
  environment: Readonly<Record<string, unknown>>,
): number | undefined {
  const raw = environment.TOPOS_MODEL_CONTEXT_WINDOW;
  if (typeof raw !== 'string' || raw.trim() === '') {
    return undefined;
  }
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export interface ContextPolicyFacts {
  readonly hostKind: 'desktop' | 'cli';
  readonly lifecycleId: string;
  readonly contextWindow?: number | undefined;
  readonly autoCompact?: unknown;
}

/** 两个宿主仅提交事实，压缩决策与缺省值由插件统一解释。 */
export function contextPolicyOf(facts: ContextPolicyFacts): ContextConfig | undefined {
  const declared = facts.contextWindow;
  const known = declared !== undefined && Number.isInteger(declared) && declared > 0;
  if (!known && facts.hostKind === 'cli') {
    return undefined;
  }
  return {
    limitTokens: known ? declared : ASSUMED_CONTEXT_WINDOW,
    limitSource: known ? 'configured' : 'assumed',
    mode: known && facts.hostKind === 'desktop' && facts.autoCompact !== false ? 'auto' : 'notify',
    lifecycleId: facts.lifecycleId,
  };
}

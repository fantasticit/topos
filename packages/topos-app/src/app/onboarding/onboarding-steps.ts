import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { BRAND_NAME } from '../../shared/lib/brand.js';

/**
 * 第一次打开时要问清楚的三件事。**顺序有意义**：先知道叫谁，再有地方干活，
 * 最后才是拿什么脑子干——反过来问，用户在还不知道这东西是什么的时候就被要求填 API Key。
 */
export const ONBOARDING_STEPS = ['name', 'workspace', 'model'] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export interface OnboardingFacts {
  /** 用户希望被怎么称呼（`desktop/config.json`）。 */
  readonly displayName?: string | undefined;
  /**
   * 用户**明说过不用称呼他**（`desktop/config.json` 的 `nameSkipped`）。
   *
   * 这是三步里唯一一个允许存在的"问过了"标记，理由见下面 `missingSteps` 的说明。
   */
  readonly nameSkipped?: boolean | undefined;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly currentModelId: string | null;
}

/**
 * 还有哪几步不知道答案。**空数组即完全不出现引导**。
 *
 * 逐项判定而不是"任一缺失就走完整三步"：一个已经用了半年、只是新装机器上还没配模型的
 * 用户，不该被从头问一遍怎么称呼他。判据都是**这台机器上有没有这份数据**，不是
 * "有没有走过引导"——记一个 `onboarded` 标记的话，数据被删之后用户会掉进一个不能用
 * 又没人告诉他为什么的界面。
 *
 * **称呼是唯一的例外**，因为它是唯一一步"缺了也不耽误事"的：没有工作区与模型时客户端
 * 事实上不能用，那时的标记会害人；而没有称呼只是换一种口吻。反过来不记这个标记的代价
 * 是确定的——点了「跳过」只活在内存里，下次开机又是一整屏引导，唯一出口还是「跳过」。
 */
export function missingSteps(facts: OnboardingFacts): readonly OnboardingStep[] {
  const missing: OnboardingStep[] = [];
  if ((facts.displayName ?? '').trim() === '' && facts.nameSkipped !== true) {
    missing.push('name');
  }
  if (facts.workspaces.length === 0) {
    missing.push('workspace');
  }
  const hasUsableDefault = facts.models.some(
    (model) => model.id === facts.currentModelId && model.available !== false,
  );
  if (!hasUsableDefault) {
    missing.push('model');
  }
  return missing;
}

/** 这一步在问什么。进度条与标题共用，两处各写一遍必然漂移。 */
export function stepTitleOf(step: OnboardingStep): string {
  if (step === 'name') {
    return '如何称呼您';
  }
  if (step === 'workspace') {
    return '选择工作区';
  }
  return '配置模型';
}

/** 这一步为什么要问。用户有权知道每一格数据的去处。 */
export function stepHintOf(step: OnboardingStep): string {
  if (step === 'name') {
    return '仅保存在本机，用于称呼您。可跳过，跳过后使用默认称呼。';
  }
  if (step === 'workspace') {
    return `工作区是 ${BRAND_NAME} 可读写的目录，任务、产物与记忆均存放于此。`;
  }
  return '模型提供推理能力。密钥仅保存在本机的模型档案中，不会上传。';
}

/** 这一步能不能跳过。**只有称呼能**——没有工作区与模型时这个界面事实上不能用。 */
export function skippableOf(step: OnboardingStep): boolean {
  return step === 'name';
}

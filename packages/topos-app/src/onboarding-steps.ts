import type { ListedModel, ListedWorkspace } from './live-state.js';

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
  if (facts.models.length === 0) {
    missing.push('model');
  }
  return missing;
}

/** 这一步在问什么。进度条与标题共用，两处各写一遍必然漂移。 */
export function stepTitleOf(step: OnboardingStep): string {
  if (step === 'name') {
    return '怎么称呼你';
  }
  if (step === 'workspace') {
    return '选一个工作区';
  }
  return '配一个模型';
}

/** 这一步为什么要问。用户有权知道每一格数据的去处。 */
export function stepHintOf(step: OnboardingStep): string {
  if (step === 'name') {
    return '只存在这台机器上，用来称呼你。跳过也行——那就用默认口吻。';
  }
  if (step === 'workspace') {
    return '工作区是它能读写的那个文件夹。所有任务、产物与记忆都落在里面。';
  }
  return '模型是它的脑子。密钥只存在本机的模型档案里，不随任何东西上传。';
}

/** 这一步能不能跳过。**只有称呼能**——没有工作区与模型时这个界面事实上不能用。 */
export function skippableOf(step: OnboardingStep): boolean {
  return step === 'name';
}

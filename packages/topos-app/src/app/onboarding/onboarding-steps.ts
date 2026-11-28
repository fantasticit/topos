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
 * 首次使用配置还缺哪些事实；引导是否出现另由窗口生命周期决定。
 *
 * 逐项判定而不是"任一缺失就走完整三步"：一个已经用了半年、只是新装机器上还没配模型的
 * 用户，不该被从头问一遍怎么称呼他。这里仅判定这台机器上的数据，不能用缺项重新打开
 * 已退出的引导；后续操作需要的配置由操作入口提示。
 *
 * 称呼的跳过意图由宿主持久化，不能在下次启动重新询问。缺少模型时仍可浏览会话、阅读
 * 历史并编辑草稿；发起新的模型运行才需要可用模型。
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
    return `工作区是${BRAND_NAME}可读写的目录。任务和产物保存在这里。`;
  }
  return '模型提供推理能力。密钥仅保存在本机的模型档案中，不会上传。';
}

/** 引导流程中仅称呼支持单步跳过；用户可退出整个引导后继续浏览与编辑。 */
export function skippableOf(step: OnboardingStep): boolean {
  return step === 'name';
}

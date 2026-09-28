/*
 * 视频桌宠的纯决策：参考 dsh-pet `src/shared/pickers.ts`（rollKind / pick / pickWeightedCategory）与
 * `src/shared/motion.ts`（planMove）。随机数由调用方传入，便于逐分支测试。
 */
import type { PetFacing } from './roam.js';
import type { PetPhase } from './choreography.js';
import type { PetVideoCategory, PetVideoMove, PetVideoWeights, PetWorkStatus } from './video.js';

export type PetVideoAmbient =
  | { readonly kind: 'idle' | 'turn' | 'move' }
  | { readonly kind: 'action'; readonly category: PetVideoCategory };

/** 朝右时镜像播放，含文字的 `noMirror` 分类跳过（参考 pickWeightedCategory）。 */
function eligibleCategories(
  categories: readonly PetVideoCategory[],
  facing: PetFacing,
): readonly PetVideoCategory[] {
  const withActions = categories.filter((one) => one.actions.length > 0 && one.weight > 0);
  const mirrored = withActions.filter((one) => !(one.noMirror === true && facing === 'right'));
  return mirrored.length > 0 ? mirrored : withActions;
}

/**
 * `roll ∈ [0,1)` → 下一段的类别。待机 / 转身 / 行走的权重与各分类权重一起按总和归一（参考 rollKind：
 * 三档权重之外的概率归入分类动作）。池为空的类别不参与。
 */
export function rollPetVideoAmbient(
  roll: number,
  weights: PetVideoWeights,
  available: { readonly turn: boolean; readonly move: boolean },
  categories: readonly PetVideoCategory[],
  facing: PetFacing,
): PetVideoAmbient {
  const eligible = eligibleCategories(categories, facing);
  const slots: [PetVideoAmbient, number][] = [
    [{ kind: 'idle' }, weights.idle],
    [{ kind: 'turn' }, available.turn ? weights.turn : 0],
    [{ kind: 'move' }, available.move ? weights.move : 0],
    ...eligible.map((category): [PetVideoAmbient, number] => [
      { kind: 'action', category },
      category.weight,
    ]),
  ];
  const total = slots.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) {
    return { kind: 'idle' };
  }
  let point = roll * total;
  for (const [slot, weight] of slots) {
    point -= weight;
    if (point < 0) {
      return slot;
    }
  }
  return slots[slots.length - 1]?.[0] ?? { kind: 'idle' };
}

/** 等概率抽一段，避开 `exclude`（参考 pick：候选全被排除时宁可重复）。 */
export function pickPetVideoClip(
  pool: readonly string[],
  roll: number,
  exclude?: string | null,
): string | undefined {
  const filtered = pool.filter((one) => one !== exclude);
  const eligible = filtered.length > 0 ? filtered : pool;
  return eligible[Math.min(eligible.length - 1, Math.floor(roll * eligible.length))];
}

export interface PetVideoStatus {
  readonly slot: PetWorkStatus;
  readonly loop: boolean;
}

/** 会话阶段 → 任务状态档：进行中的阶段循环播放，出错播一次；空闲交还动作链。 */
export function petVideoStatusOf(phase: PetPhase | undefined): PetVideoStatus | null {
  switch (phase) {
    case 'queued':
      return { slot: 'thinking', loop: true };
    case 'running':
      return { slot: 'working', loop: true };
    case 'needs-input':
      return { slot: 'waiting', loop: true };
    case 'error':
      return { slot: 'error', loop: false };
    default:
      return null;
  }
}

/** 参考 dsh-pet 的基准宠物宽（px）：行走距离按实际宽度等比缩放。 */
export const PET_VIDEO_REFERENCE_WIDTH = 462;

export interface PetVideoMovePlan {
  readonly fromX: number;
  readonly toX: number;
  readonly facing: PetFacing;
  readonly leadSec: number;
  readonly tailSec: number;
}

/**
 * 行走规划（参考 planMove）：朝当前方向走 [minDist, maxDist]（按宠物宽缩放）；越界就掉头，两边都放不下返回 `null`。
 */
export function planPetVideoMove(input: {
  readonly x: number;
  readonly minX: number;
  readonly maxX: number;
  readonly width: number;
  readonly facing: PetFacing;
  readonly move: PetVideoMove;
  readonly roll: number;
}): PetVideoMovePlan | null {
  const scale = input.width / PET_VIDEO_REFERENCE_WIDTH;
  const distance =
    (input.move.minDist + (input.move.maxDist - input.move.minDist) * input.roll) * scale;
  const toward = (facing: PetFacing): PetVideoMovePlan | null => {
    const toX = input.x + (facing === 'right' ? distance : -distance);
    return toX < input.minX || toX > input.maxX
      ? null
      : { fromX: input.x, toX, facing, leadSec: input.move.leadSec, tailSec: input.move.tailSec };
  };
  return toward(input.facing) ?? toward(input.facing === 'right' ? 'left' : 'right');
}

/** 行走进度（参考 startMoveDrive）：前 lead 秒与后 tail 秒原地，中段按 `currentTime` 匀速。 */
export function petVideoMoveProgress(
  time: number,
  duration: number,
  leadSec: number,
  tailSec: number,
): number {
  const travel = Math.max(0.1, duration - leadSec - tailSec);
  if (time <= leadSec) {
    return 0;
  }
  if (time >= duration - tailSec) {
    return 1;
  }
  return (time - leadSec) / travel;
}

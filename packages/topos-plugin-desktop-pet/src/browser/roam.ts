/*
 * 漫游规划：参考 dsh-pet `src/shared/motion.ts` 的 `planMove`。
 * 坐标是舞台坐标里桌宠盒左上角的 x；边界由舞台给出，已经扣掉了身体两侧的透明余量。
 */

export interface PetBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export type PetFacing = 'left' | 'right';

export interface PetRoamPlan {
  readonly fromX: number;
  readonly toX: number;
  readonly facing: PetFacing;
  readonly durationMs: number;
}

/** 漫游距离，单位是身宽。 */
export const PET_ROAM_DISTANCE: readonly [number, number] = [1.2, 2.4];
/** 漫游速度（身宽/秒），与 2 倍速的跑步片段大致对上步幅。 */
export const PET_ROAM_SPEED = 0.9;
/** 起步与收步的缓入缓出时长。 */
export const PET_ROAM_RAMP_MS = 180;

function planToward(
  x: number,
  bounds: PetBounds,
  facing: PetFacing,
  distance: number,
  width: number,
): PetRoamPlan | null {
  const toX = facing === 'right' ? x + distance : x - distance;
  if (toX < bounds.minX || toX > bounds.maxX) {
    return null;
  }
  return {
    fromX: x,
    toX,
    facing,
    durationMs: Math.round((distance / (PET_ROAM_SPEED * width)) * 1000),
  };
}

/** 朝当前方向放不下就掉头；两边都放不下返回 `null`，调用方改播小动作。 */
export function planPetRoam(input: {
  readonly x: number;
  readonly bounds: PetBounds;
  readonly width: number;
  readonly facing: PetFacing;
  readonly roll: number;
}): PetRoamPlan | null {
  if (input.width <= 0) {
    return null;
  }
  const [minimum, maximum] = PET_ROAM_DISTANCE;
  const distance = input.width * (minimum + (maximum - minimum) * input.roll);
  const opposite: PetFacing = input.facing === 'right' ? 'left' : 'right';
  return (
    planToward(input.x, input.bounds, input.facing, distance, input.width) ??
    planToward(input.x, input.bounds, opposite, distance, input.width)
  );
}

/** 梯形速度曲线下 `elapsed` 时刻的位置；`done` 表示已到达。 */
export function petRoamPosition(
  plan: PetRoamPlan,
  elapsedMs: number,
): { readonly x: number; readonly done: boolean } {
  const duration = Math.max(1, plan.durationMs);
  const t = Math.max(0, Math.min(duration, elapsedMs));
  const ramp = Math.min(PET_ROAM_RAMP_MS, duration / 2);
  const cruise = 1 / (duration - ramp);
  let progress: number;
  if (t < ramp) {
    progress = (0.5 * cruise * t * t) / ramp;
  } else if (t <= duration - ramp) {
    progress = 0.5 * cruise * ramp + cruise * (t - ramp);
  } else {
    const left = duration - t;
    progress = 1 - (0.5 * cruise * left * left) / ramp;
  }
  return {
    x: plan.fromX + (plan.toX - plan.fromX) * progress,
    done: elapsedMs >= duration,
  };
}

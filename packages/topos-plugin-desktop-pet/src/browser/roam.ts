/*
 * 原地跑步：参考 dsh-pet 的漫游被改成原地动画——跑步片段只在原地播，不移动桌宠。
 * 用户验收时明确要求「左右跑步应是原地动画」：移动整个独立窗口会让桌宠在桌面上乱窜。
 */

/** 桌宠盒左上角在舞台坐标里的可活动范围（甩抛与拖拽的边界）。 */
export interface PetBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export type PetFacing = 'left' | 'right';

/** 一次原地跑步播几个完整步态周期。 */
export const PET_RUN_CYCLES: readonly [number, number] = [3, 5];

/** `roll ∈ [0,1)` → 朝向与周期数。 */
export function planPetRun(roll: number): { readonly facing: PetFacing; readonly cycles: number } {
  const [minimum, maximum] = PET_RUN_CYCLES;
  const span = maximum - minimum + 1;
  const bucket = Math.min(span * 2 - 1, Math.floor(Math.max(0, roll) * span * 2));
  return { facing: bucket % 2 === 0 ? 'left' : 'right', cycles: minimum + Math.floor(bucket / 2) };
}

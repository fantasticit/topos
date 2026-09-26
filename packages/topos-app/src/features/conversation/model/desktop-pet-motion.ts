import {
  isDesktopPetInteractionState,
  type DesktopPetInteractionState,
  type DesktopPetVisualState,
} from '@/features/conversation/model/desktop-pet-state.js';

/** v2 图集固定为 8 列，各标准动作行只播放自己的有效帧。 */
const V2_SPRITE_FRAME_COUNTS = [6, 8, 8, 4, 5, 8, 6, 6, 6, 8, 8] as const;

type StillState = 'idle' | 'sitting' | 'sleeping';

/** 没有任务也没有互动时桌宠停在待机首帧：写实全身像的待机帧之间姿态差异在桌面上清晰可见。 */
function isStillState(visual: DesktopPetVisualState): visual is StillState {
  return visual === 'idle' || visual === 'sitting' || visual === 'sleeping';
}

const V2_STABLE_FRAME_DURATION: Readonly<
  Record<Exclude<DesktopPetVisualState, DesktopPetInteractionState | StillState>, number>
> = {
  working: 380,
  attention: 460,
  error: 400,
  curious: 480,
};

const INTERACTION_FRAME_DURATION = 380;

export interface DesktopPetMotionPlan {
  readonly spriteRow: number;
  readonly frameCount: number;
  readonly frameDuration: number;
  readonly duration: number | null;
  readonly loop: boolean;
}

/** 状态对应的 v2 图集动作行。 */
export function desktopPetSpriteRow(visual: DesktopPetVisualState): number {
  if (visual === 'dash') {
    return 1;
  }
  if (visual === 'tail-chase') {
    return 2;
  }
  if (visual === 'hand-five') {
    return 3;
  }
  if (visual === 'belly-bounce' || visual === 'foot-tickle') {
    return 4;
  }
  if (visual === 'error') {
    return 5;
  }
  if (visual === 'attention') {
    return 6;
  }
  if (visual === 'working') {
    return 7;
  }
  if (
    visual === 'curious' ||
    visual === 'ear-rub' ||
    visual === 'head-pat' ||
    visual === 'face-poke'
  ) {
    return 8;
  }
  return 0;
}

/** v2 图集某一动作行的有效帧数。 */
export function desktopPetRowFrameCount(row: number): number {
  return V2_SPRITE_FRAME_COUNTS[row] ?? 0;
}

/**
 * `smoothFactor` 为该行补帧条带的帧数倍数（S6）：循环行播放全部 n×f 帧，互动行播到最后一个
 * 原帧为止（(n−1)×f+1 帧）；单帧时长取原值的 1/f，相邻原帧之间的时间不变。
 */
export function desktopPetMotionPlan(
  visual: DesktopPetVisualState,
  columns: number,
  smoothFactor = 1,
): DesktopPetMotionPlan {
  const spriteRow = desktopPetSpriteRow(visual);
  if (isStillState(visual)) {
    return { spriteRow, frameCount: 1, frameDuration: 0, duration: null, loop: false };
  }
  const keyFrames = Math.min(columns, V2_SPRITE_FRAME_COUNTS[spriteRow] ?? columns);
  const interaction = isDesktopPetInteractionState(visual);
  const frameCount = interaction ? (keyFrames - 1) * smoothFactor + 1 : keyFrames * smoothFactor;
  const baseDuration = interaction ? INTERACTION_FRAME_DURATION : V2_STABLE_FRAME_DURATION[visual];
  const frameDuration = Math.round(baseDuration / smoothFactor);
  return {
    spriteRow,
    frameCount,
    frameDuration,
    duration: interaction ? frameCount * frameDuration : null,
    loop: !interaction,
  };
}

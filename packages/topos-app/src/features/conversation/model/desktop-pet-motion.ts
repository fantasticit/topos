import {
  isDesktopPetInteractionState,
  type DesktopPetInteractionState,
  type DesktopPetVisualState,
} from '@/features/conversation/model/desktop-pet-state.js';

/** v2 图集固定为 8 列，各标准动作行只播放自己的有效帧。 */
const V2_SPRITE_FRAME_COUNTS = [6, 8, 8, 4, 5, 8, 6, 6, 6, 8, 8] as const;

const V2_STABLE_FRAME_DURATION: Readonly<
  Record<Exclude<DesktopPetVisualState, DesktopPetInteractionState>, number>
> = {
  idle: 520,
  working: 380,
  attention: 460,
  error: 400,
  sitting: 520,
  sleeping: 560,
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

function spriteRowOf(visual: DesktopPetVisualState): number {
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

export function desktopPetMotionPlan(
  visual: DesktopPetVisualState,
  columns: number,
): DesktopPetMotionPlan {
  const spriteRow = spriteRowOf(visual);
  const frameCount = Math.min(columns, V2_SPRITE_FRAME_COUNTS[spriteRow] ?? columns);
  const interaction = isDesktopPetInteractionState(visual);
  const frameDuration = interaction ? INTERACTION_FRAME_DURATION : V2_STABLE_FRAME_DURATION[visual];
  return {
    spriteRow,
    frameCount,
    frameDuration,
    duration: interaction ? frameCount * frameDuration : null,
    loop: !interaction,
  };
}

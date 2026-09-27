import {
  isDesktopPetInteractionState,
  type DesktopPetInteractionState,
  type DesktopPetStableState,
  type DesktopPetVisualState,
} from '@/features/conversation/model/desktop-pet-state.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import type { DesktopPetMotionProfile } from '@/shared/lib/desktop-pet-motion.js';

/** v2 图集固定为 8 列，各标准动作行只播放自己的有效帧。 */
const V2_SPRITE_FRAME_COUNTS = [6, 8, 8, 4, 5, 8, 6, 6, 6, 8, 8] as const;

/** 所有桌宠动作统一以素材声明速度的二分之一播放。 */
export const DESKTOP_PET_PLAYBACK_SLOWDOWN = 2;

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

function legacyFrameDuration(visual: DesktopPetVisualState): number {
  if (isDesktopPetInteractionState(visual)) {
    return INTERACTION_FRAME_DURATION;
  }
  if (isStillState(visual)) {
    return 0;
  }
  return V2_STABLE_FRAME_DURATION[visual];
}

export interface DesktopPetMotionPlan {
  readonly spriteRow: number;
  readonly frameCount: number;
  readonly frameDuration: number;
  readonly duration: number | null;
  readonly loop: boolean;
}

/** 只有实际具备逐帧素材的状态才占用帧计时器；旧版静态互动仍由结束计时器收尾。 */
export function desktopPetFrameSequenceActive(
  installed: boolean,
  legacySequence: boolean,
  stageMotionActive: boolean,
  visual: DesktopPetVisualState,
): boolean {
  return (
    (installed || legacySequence) && (stageMotionActive || isDesktopPetInteractionState(visual))
  );
}

const STAGE_MOTION_DELAYS: Readonly<
  Record<Exclude<DesktopPetStableState, 'sitting' | 'sleeping'>, readonly [number, number]>
> = {
  idle: [18_000, 30_000],
  working: [7_000, 11_000],
  attention: [9_000, 13_000],
  error: [11_000, 15_000],
};

/** 稳定阶段只偶尔动一次；坐下与睡眠不自行唤醒。 */
export function desktopPetStageMotionDelay(
  stable: DesktopPetStableState,
  sample: number,
): number | null {
  if (stable === 'sitting' || stable === 'sleeping') {
    return null;
  }
  const [minimum, maximum] = STAGE_MOTION_DELAYS[stable];
  return Math.round(minimum + (maximum - minimum) * Math.max(0, Math.min(1, sample)));
}

/** 状态对应的 v2 图集动作行。 */
export function desktopPetSpriteRow(
  visual: DesktopPetVisualState,
  phase?: UiSession['phase'],
): number {
  if (visual === 'working' && phase === 'running') {
    return 1;
  }
  if (visual === 'working' && phase === 'queued') {
    return 6;
  }
  if (visual === 'dash' || visual === 'run-right') {
    return 1;
  }
  if (visual === 'tail-chase' || visual === 'run-left') {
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
    return 8;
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
 * Topos 原生动作清单存在时，播放帧数和内容 FPS 均由包声明；旧包继续使用 8×11 图集节奏。
 */
export function desktopPetMotionPlan(
  visual: DesktopPetVisualState,
  columns: number,
  motion?: DesktopPetMotionProfile,
  stageMotionActive = false,
  continuousInteraction = false,
  phase?: UiSession['phase'],
): DesktopPetMotionPlan {
  const spriteRow = desktopPetSpriteRow(visual, phase);
  const action = motion?.actions[spriteRow];
  const interaction = isDesktopPetInteractionState(visual);
  if (
    (isStillState(visual) && (visual !== 'idle' || action === undefined)) ||
    (!interaction && !stageMotionActive)
  ) {
    return { spriteRow, frameCount: 1, frameDuration: 0, duration: null, loop: false };
  }
  const keyFrames = Math.min(columns, V2_SPRITE_FRAME_COUNTS[spriteRow] ?? columns);
  const loop = continuousInteraction && (visual === 'run-left' || visual === 'run-right');
  let frameCount = keyFrames;
  if (action !== undefined) {
    frameCount = loop ? action.loopFrameCount : action.onceFrameCount;
  }
  const baseDuration = legacyFrameDuration(visual);
  const frameDuration =
    (action === undefined ? baseDuration : 1_000 / action.fps) * DESKTOP_PET_PLAYBACK_SLOWDOWN;
  return {
    spriteRow,
    frameCount,
    frameDuration,
    duration: loop ? null : frameCount * frameDuration,
    loop,
  };
}

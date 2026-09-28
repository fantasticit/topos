/*
 * 桌宠编排的纯决策：片段表、动作链抽取、任务状态映射。
 *
 * 语义逐条对照参考实现 dsh-pet（`src/shared/pickers.ts` 的 `rollKind` / `pick`，
 * `runtime/electron-helper/sprite.js` 的 `playIdle` / `handleEnded` / `resumeWorkStatusAnim`）。
 * 不依赖 DOM 与计时器，随机数由调用方传入，便于逐分支测试。
 */
import type { DESKTOP_PET_ACTION_IDS } from './motion.js';

export type PetClipId = (typeof DESKTOP_PET_ACTION_IDS)[number];

/**
 * 姿态族：正面站立、侧身、腾空。
 *
 * 参考素材每段首尾都是同一个标准正面站立，所以任意两段交叉淡入都不会出现双影；我们的素材
 * 不满足这条（首尾与待机首帧差 8–30，见 change `topos-desktop-pet-choreography`），
 * 只有同族之间淡入才读作动作过渡，跨族淡入会合成出两个不同朝向的角色。
 */
export type PetStance = 'front' | 'side' | 'air';

export interface PetClipSpec {
  readonly id: PetClipId;
  readonly row: number;
  readonly stance: PetStance;
  /** 相对素材 FPS 的播放倍率。 */
  readonly playbackRate: number;
  /**
   * 用图集里的真实关键帧而不是平滑条带。run 行的平滑条带是 8 张关键帧插值出的 72 帧：
   * 换腿处两条腿互相融合成重影，一个步态周期被拉到 3 秒，看上去一直是同一个动作。
   */
  readonly keyframeFps?: number;
}

export const PET_CLIPS: Readonly<Record<PetClipId, PetClipSpec>> = {
  idle: { id: 'idle', row: 0, stance: 'front', playbackRate: 1 },
  'run-right': { id: 'run-right', row: 1, stance: 'side', playbackRate: 1, keyframeFps: 10 },
  'run-left': { id: 'run-left', row: 2, stance: 'side', playbackRate: 1, keyframeFps: 10 },
  wave: { id: 'wave', row: 3, stance: 'front', playbackRate: 1 },
  jump: { id: 'jump', row: 4, stance: 'air', playbackRate: 1 },
  failed: { id: 'failed', row: 5, stance: 'front', playbackRate: 1 },
  waiting: { id: 'waiting', row: 6, stance: 'front', playbackRate: 1 },
  working: { id: 'working', row: 7, stance: 'front', playbackRate: 1 },
  review: { id: 'review', row: 8, stance: 'front', playbackRate: 1 },
};

/** 同族之间交叉淡入的时长（ms）。 */
export const PET_CROSSFADE_MS = 140;

export function petClipCrossfades(from: PetClipId | null, to: PetClipId): boolean {
  return from !== null && from !== to && PET_CLIPS[from].stance === PET_CLIPS[to].stance;
}

export type PetPhase = 'idle' | 'queued' | 'running' | 'needs-input' | 'error';

export interface PetStatusClip {
  readonly clip: PetClipId;
  readonly loop: boolean;
}

/** 会话阶段对应的状态片段；`null` 表示交还给自主动作链。 */
export function petStatusClip(phase: PetPhase | undefined): PetStatusClip | null {
  switch (phase) {
    case 'running':
      return { clip: 'working', loop: true };
    case 'queued':
      return { clip: 'waiting', loop: true };
    case 'needs-input':
      return { clip: 'review', loop: true };
    case 'error':
      return { clip: 'failed', loop: false };
    default:
      return null;
  }
}

/** 任务从进行中回到空闲时播一次的收尾片段（参考 workStatus 的 success 档）。 */
export function petPhaseFinaleClip(
  previous: PetPhase | undefined,
  next: PetPhase | undefined,
): PetClipId | null {
  const wasBusy = previous === 'running' || previous === 'queued';
  return wasBusy && (next === 'idle' || next === undefined) ? 'wave' : null;
}

export interface PetAmbientWeights {
  readonly idle: number;
  readonly move: number;
  readonly action: number;
}

export const PET_AMBIENT_WEIGHTS: PetAmbientWeights = { idle: 40, move: 25, action: 35 };

export type PetAmbientKind = 'idle' | 'move' | 'action';

/** `roll ∈ [0,1)` → 下一段的类别（参考 `rollKind`，权重按总和归一）。 */
export function rollPetAmbient(roll: number, weights = PET_AMBIENT_WEIGHTS): PetAmbientKind {
  const total = weights.idle + weights.move + weights.action || 1;
  const point = roll * total;
  if (point < weights.idle) {
    return 'idle';
  }
  return point < weights.idle + weights.move ? 'move' : 'action';
}

export interface WeightedClip {
  readonly clip: PetClipId;
  readonly weight: number;
}

export const PET_AMBIENT_ACTIONS: readonly WeightedClip[] = [
  { clip: 'wave', weight: 2 },
  { clip: 'review', weight: 1 },
  { clip: 'jump', weight: 1 },
];

/** 按权重抽一段，避开 `exclude`（参考 `pick` 的「宁可重复也不返回空」）。 */
export function pickWeightedClip(
  pool: readonly WeightedClip[],
  roll: number,
  exclude?: PetClipId,
): PetClipId {
  const filtered = pool.filter((item) => item.clip !== exclude);
  const eligible = filtered.length > 0 ? filtered : pool;
  const total = eligible.reduce((sum, item) => sum + item.weight, 0);
  let point = roll * total;
  for (const item of eligible) {
    point -= item.weight;
    if (point < 0) {
      return item.clip;
    }
  }
  return eligible[eligible.length - 1]?.clip ?? 'idle';
}

/** 点击身体中间时的回应池：随机抽一段，避开刚播过的那段。 */
export const PET_CLICK_REACTIONS: readonly WeightedClip[] = [
  { clip: 'wave', weight: 2 },
  { clip: 'jump', weight: 2 },
  { clip: 'review', weight: 1 },
];

/**
 * 人物部位：按点在桌宠盒里的位置划分。头部在上 1/3，腿脚在下 30%，其余是身体；
 * 身体与腿脚高度上再分左右两侧（点击那里是原地往那边跑）。
 */
export type PetTouchRegion = 'head' | 'body' | 'feet' | 'left' | 'right';

export function petTouchRegion(ratioX: number, ratioY: number): PetTouchRegion {
  if (ratioY < 1 / 3) {
    return 'head';
  }
  if (ratioX < 1 / 3) {
    return 'left';
  }
  if (ratioX > 2 / 3) {
    return 'right';
  }
  return ratioY > 0.7 ? 'feet' : 'body';
}

/** 抚摸某个部位的回应：摸头害羞、摸身体挥手、碰腿脚怕痒跳起来。两侧按身体算。 */
export function petStrokeClip(region: PetTouchRegion): PetClipId {
  if (region === 'head') {
    return 'waiting';
  }
  return region === 'feet' ? 'jump' : 'wave';
}

/** 抚摸需要在同一部位累计划动的距离（px），鼠标路过不算。 */
export const PET_STROKE_DISTANCE = 80;
/** 两次划动间隔超过它就重新累计。 */
export const PET_STROKE_GAP_MS = 400;

/** 拖拽时停住的顶点帧：jump 片段的中点。 */
export function petJumpApexFrame(frameCount: number): number {
  return Math.max(0, Math.floor(frameCount / 2) - 1);
}

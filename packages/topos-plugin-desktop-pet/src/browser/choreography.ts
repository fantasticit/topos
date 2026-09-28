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
  /** 相对素材 FPS 的播放倍率。run 行一个步态周期约 1.5 秒，原速看上去是慢动作。 */
  readonly playbackRate: number;
}

export const PET_CLIPS: Readonly<Record<PetClipId, PetClipSpec>> = {
  idle: { id: 'idle', row: 0, stance: 'front', playbackRate: 1 },
  'run-right': { id: 'run-right', row: 1, stance: 'side', playbackRate: 2 },
  'run-left': { id: 'run-left', row: 2, stance: 'side', playbackRate: 2 },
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

export const PET_AMBIENT_WEIGHTS: PetAmbientWeights = { idle: 55, move: 20, action: 25 };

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

/** 点击回应轮换：连续点击看得到两种不同回应。 */
export function nextPetClickReaction(previous: PetClipId | null): PetClipId {
  return previous === 'wave' ? 'jump' : 'wave';
}

/** 拖拽时停住的顶点帧：jump 片段的中点。 */
export function petJumpApexFrame(frameCount: number): number {
  return Math.max(0, Math.floor(frameCount / 2) - 1);
}

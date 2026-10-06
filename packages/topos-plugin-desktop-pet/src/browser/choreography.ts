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
 * 片段规格：一律用 8×11 图集里的真实关键帧。
 *
 * 平滑条带是把 4–8 张关键帧插值成 36–72 帧：肢体在插值帧里互相融合成重影（实机验收看到的「粘连」），
 * 各动作被拉成 1.5–3 秒且按同一个 24 FPS 播放，快慢不一。片段之间也不做交叉淡入——两个不同姿势
 * 叠在一起同样是重影。
 */
export interface PetClipSpec {
  readonly id: PetClipId;
  readonly row: number;
  /** 关键帧的播放速度。 */
  readonly fps: number;
  /** 正放再倒放：动作结束时回到起始站姿，衔接下一段不跳；跑步、跳跃只正放。 */
  readonly pingPong: boolean;
}

export const PET_CLIPS: Readonly<Record<PetClipId, PetClipSpec>> = {
  // 实机验收：点击回应偏快，整体放慢约 1.5 倍（挥手全程约 2 秒）；跑步保持 10 FPS，再慢就像慢动作。
  idle: { id: 'idle', row: 0, fps: 4, pingPong: true },
  'run-right': { id: 'run-right', row: 1, fps: 10, pingPong: false },
  'run-left': { id: 'run-left', row: 2, fps: 10, pingPong: false },
  wave: { id: 'wave', row: 3, fps: 3.5, pingPong: true },
  jump: { id: 'jump', row: 4, fps: 5, pingPong: false },
  failed: { id: 'failed', row: 5, fps: 4, pingPong: true },
  waiting: { id: 'waiting', row: 6, fps: 4, pingPong: true },
  working: { id: 'working', row: 7, fps: 5, pingPong: true },
  review: { id: 'review', row: 8, fps: 4, pingPong: true },
};

/** 一只宠物的关键帧修正（内置宠物由审计脚本生成，用户宠物没有）。 */
export interface PetKeyframeFixes {
  /** 跳跃素材不离地、人物被放大：运行时改用程序化跳跃，拖拽拎起停在待机姿势。 */
  readonly fakeJump: boolean;
  /** 各动作要剔除的关键帧序号（镜头推近、人物突然变大的帧）。 */
  readonly drop: Readonly<Partial<Record<PetClipId, readonly number[]>>>;
}

/**
 * 片段播放顺序（关键帧序号）。正放再倒放时：一次片段回到首帧结束；循环片段不重复首尾帧，
 * 否则循环衔接处会在同一帧上停两拍。`drop` 里的坏帧先剔除，至少保留一帧。
 */
export function petKeyframeSequence(
  count: number,
  pingPong: boolean,
  loop: boolean,
  drop: readonly number[] = [],
): number[] {
  const all = Array.from({ length: Math.max(1, count) }, (_value, index) => index);
  const kept = all.filter((index) => !drop.includes(index));
  const forward = kept.length > 0 ? kept : [0];
  if (!pingPong || forward.length < 2) {
    return forward;
  }
  const backward = forward.slice(0, -1).reverse();
  return loop ? [...forward, ...backward.slice(0, -1)] : [...forward, ...backward];
}

export type PetPhase = 'idle' | 'queued' | 'running' | 'needs-input' | 'error';

export type PetTaskVisualState = 'idle' | 'working' | 'attention' | 'error';

const PET_PHASE_LABELS: Readonly<Record<PetPhase | 'none', string>> = {
  none: '随时待命',
  idle: '随时待命',
  queued: '任务正在排队',
  running: '正在处理任务',
  'needs-input': '正在等您确认',
  error: '任务遇到问题',
};

export function petPhaseOf(value: unknown): PetPhase | undefined {
  return value === 'idle' ||
    value === 'queued' ||
    value === 'running' ||
    value === 'needs-input' ||
    value === 'error'
    ? value
    : undefined;
}

export function petTaskVisualStateOf(phase: PetPhase | undefined): PetTaskVisualState {
  if (phase === 'running' || phase === 'queued') {
    return 'working';
  }
  if (phase === 'needs-input') {
    return 'attention';
  }
  return phase === 'error' ? 'error' : 'idle';
}

export function petPhaseLabelOf(phase: PetPhase | undefined): string {
  return PET_PHASE_LABELS[phase ?? 'none'];
}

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
  return Math.max(0, Math.floor((frameCount - 1) / 2));
}

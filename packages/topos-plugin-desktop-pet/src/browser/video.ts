/*
 * 视频片段桌宠：每个动作一段首尾同站姿的透明视频。
 * 清单由 `tools/pet-video/build.mjs` 生成；这里负责把 pet.json 与片段地址校验成运行时档案。
 */

export type PetWorkStatus = 'thinking' | 'working' | 'waiting' | 'success' | 'error';

export const PET_WORK_STATUSES: readonly PetWorkStatus[] = [
  'thinking',
  'working',
  'waiting',
  'success',
  'error',
];

export interface PetVideoClip {
  /** VP9-alpha：Chromium / WebView2。 */
  readonly webm: string;
  /** HEVC-alpha：WKWebView。 */
  readonly mov?: string | undefined;
  /** 首帧海报：设置页预览、加载前占位。 */
  readonly poster: string;
  readonly duration: number;
}

export interface PetVideoMove {
  readonly clip: string;
  readonly leadSec: number;
  readonly tailSec: number;
  readonly minDist: number;
  readonly maxDist: number;
}

export interface PetVideoCategory {
  readonly id: string;
  readonly weight: number;
  readonly actions: readonly string[];
  /** 含文字等不能镜像的动作：朝右时跳过。 */
  readonly noMirror?: boolean | undefined;
}

export interface PetVideoAnimations {
  readonly idle: readonly string[];
  readonly turn: readonly string[];
  readonly drag: readonly string[];
  readonly clicks: readonly string[];
  readonly touch: { readonly head?: readonly string[]; readonly feet?: readonly string[] };
  readonly moves: readonly PetVideoMove[];
  readonly categories: readonly PetVideoCategory[];
  readonly workStatus: Readonly<Partial<Record<PetWorkStatus, readonly string[]>>>;
}

export interface PetVideoWeights {
  readonly idle: number;
  readonly turn: number;
  readonly move: number;
}

export interface DesktopPetVideoProfile {
  readonly renderer: 'topos-video';
  readonly canvas: {
    readonly width: 640;
    readonly height: 360;
    readonly feetY: number;
    /** 身体命中区（画布坐标）：x0, y0, x1, y1。 */
    readonly hitBox: readonly [number, number, number, number];
  };
  readonly clips: Readonly<Record<string, PetVideoClip>>;
  readonly animations: PetVideoAnimations;
  readonly weights: PetVideoWeights;
}

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasVersionField(value: unknown, seen: Set<object> = new Set()): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (!Array.isArray(value)) {
    if (
      Object.hasOwn(value, 'version') ||
      Object.hasOwn(value, 'schemaVersion') ||
      Object.hasOwn(value, 'spriteVersionNumber')
    ) {
      return true;
    }
  }
  return Object.values(value).some((one) => hasVersionField(one, seen));
}

function ids(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [];
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function movesOf(value: unknown): PetVideoMove[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(isRow).flatMap((row) =>
    typeof row.clip === 'string'
      ? [
          {
            clip: row.clip,
            leadSec: finite(row.leadSec, 1.5),
            tailSec: finite(row.tailSec, 2),
            minDist: finite(row.minDist, 120),
            maxDist: finite(row.maxDist, 320),
          },
        ]
      : [],
  );
}

function categoriesOf(value: unknown): PetVideoCategory[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(isRow).flatMap((row) =>
    typeof row.id === 'string'
      ? [
          {
            id: row.id,
            weight: Math.max(0, finite(row.weight, 0)),
            actions: ids(row.actions),
            ...(row.noMirror === true ? { noMirror: true } : {}),
          },
        ]
      : [],
  );
}

/** 只保留确实有片段的引用：清单里写了、文件没到的片段一律剔除，不让播放器去请求 404。 */
function animationsOf(value: Row, has: (id: string) => boolean): PetVideoAnimations {
  const keep = (list: readonly string[]) => list.filter(has);
  const touch = isRow(value.touch) ? value.touch : {};
  const status = isRow(value.workStatus) ? value.workStatus : {};
  return {
    idle: keep(ids(value.idle)),
    turn: keep(ids(value.turn)),
    drag: keep(ids(value.drag)),
    clicks: keep(ids(value.clicks)),
    touch: {
      ...(keep(ids(touch.head)).length > 0 ? { head: keep(ids(touch.head)) } : {}),
      ...(keep(ids(touch.feet)).length > 0 ? { feet: keep(ids(touch.feet)) } : {}),
    },
    moves: movesOf(value.moves).filter((move) => has(move.clip)),
    categories: categoriesOf(value.categories)
      .map((category) => ({ ...category, actions: keep(category.actions) }))
      .filter((category) => category.actions.length > 0),
    workStatus: Object.fromEntries(
      PET_WORK_STATUSES.map((name) => [name, keep(ids(status[name]))] as const).filter(
        ([, list]) => list.length > 0,
      ),
    ),
  };
}

function hitBoxOf(value: unknown): [number, number, number, number] {
  const box = Array.isArray(value) ? value.map((one) => finite(one, Number.NaN)) : [];
  return box.length === 4 && box.every(Number.isFinite)
    ? (box as [number, number, number, number])
    : [200, 50, 440, 335];
}

/**
 * pet.json → 运行时档案。`urlOf(clip, ext)` 给出片段文件的地址，没有该文件时返回 `undefined`。
 * 至少要有 idle 片段；webm 与海报缺一的片段视为不存在。
 */
export function petVideoProfileOf(
  manifest: unknown,
  urlOf: (clip: string, ext: 'webm' | 'mov' | 'png') => string | undefined,
): DesktopPetVideoProfile | undefined {
  if (
    !isRow(manifest) ||
    hasVersionField(manifest) ||
    manifest.renderer !== 'topos-video' ||
    !isRow(manifest.clips) ||
    !isRow(manifest.animations)
  ) {
    return undefined;
  }
  const clips: Record<string, PetVideoClip> = {};
  for (const [id, row] of Object.entries(manifest.clips)) {
    const webm = urlOf(id, 'webm');
    const poster = urlOf(id, 'png');
    if (webm === undefined || poster === undefined) {
      continue;
    }
    const mov = urlOf(id, 'mov');
    clips[id] = {
      webm,
      poster,
      duration: finite(isRow(row) ? row.duration : undefined, 0),
      ...(mov === undefined ? {} : { mov }),
    };
  }
  const animations = animationsOf(manifest.animations, (id) => clips[id] !== undefined);
  if (animations.idle.length === 0) {
    return undefined;
  }
  const canvas = isRow(manifest.canvas) ? manifest.canvas : {};
  const weights = isRow(manifest.weights) ? manifest.weights : {};
  return {
    renderer: 'topos-video',
    canvas: {
      width: 640,
      height: 360,
      feetY: finite(canvas.feetY, 330),
      hitBox: hitBoxOf(canvas.hitBox),
    },
    clips,
    animations,
    weights: {
      idle: Math.max(0, finite(weights.idle, 40)),
      turn: Math.max(0, finite(weights.turn, 10)),
      move: Math.max(0, finite(weights.move, 10)),
    },
  };
}

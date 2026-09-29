/**
 * pet.json 的生成与合并：按片段 id 的命名约定把片段归入各动作池；已有清单时只更新片段与时长，
 * 保留手调过的权重、行走参数与分类。
 */
import { CANVAS } from './metrics.mjs';

export const WORK_STATUS = ['thinking', 'working', 'waiting', 'success', 'error'];
const HIT_BOX = [200, 50, 440, 335];
const VERSION_FIELDS = new Set(['version', 'schemaVersion', 'spriteVersionNumber']);

export function petVersionFieldPath(value, path = 'pet.json', seen = new Set()) {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return undefined;
  }
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    const childPath = Array.isArray(value) ? `${path}[${key}]` : `${path}.${key}`;
    if (VERSION_FIELDS.has(key)) {
      return childPath;
    }
    const found = petVersionFieldPath(child, childPath, seen);
    if (found !== undefined) {
      return found;
    }
  }
  return undefined;
}

export function assertNoPetVersionFields(value) {
  const field = petVersionFieldPath(value);
  if (field !== undefined) {
    throw new Error(`宠物包没有格式版本；请删除 ${field}。`);
  }
}

/** 按命名约定归池：idle*、look-around*、walk*、dragged*、click-*、status-<档>，其余进「小动作」分类。 */
export function defaultAnimations(ids) {
  const sorted = [...ids].sort();
  const pick = (test) => sorted.filter(test);
  const clicks = pick((id) => id.startsWith('click-'));
  const statusOf = (name) =>
    pick((id) => id === `status-${name}` || id.startsWith(`status-${name}-`));
  const claimed = (id) =>
    id.startsWith('idle') ||
    id.startsWith('look-around') ||
    id.startsWith('walk') ||
    id.startsWith('dragged') ||
    id.startsWith('click-') ||
    id.startsWith('status-');
  const small = pick((id) => !claimed(id));
  const touch = {};
  if (clicks.includes('click-shy')) {
    touch.head = ['click-shy'];
  }
  if (clicks.includes('click-tickle')) {
    touch.feet = ['click-tickle'];
  }
  return {
    idle: pick((id) => id.startsWith('idle')),
    turn: pick((id) => id.startsWith('look-around')),
    drag: pick((id) => id.startsWith('dragged')),
    clicks,
    touch,
    moves: pick((id) => id.startsWith('walk')).map((clip) => ({
      clip,
      leadSec: 1.5,
      tailSec: 2,
      minDist: 120,
      maxDist: 320,
    })),
    categories: small.length > 0 ? [{ id: 'small', weight: 40, actions: small }] : [],
    workStatus: Object.fromEntries(
      WORK_STATUS.map((name) => [name, statusOf(name)]).filter(([, list]) => list.length > 0),
    ),
  };
}

/**
 * 新清单：本次构建的片段覆盖同名旧条目，没重建的旧片段保留（只重做几段时其余照常可用）；
 * 已有清单时保留手调过的动画池与权重。
 * 新加的片段若没被任何池引用，由 `check` 报出，不会被悄悄塞进某个池。
 */
export function mergePetManifest(existing, next) {
  assertNoPetVersionFields(existing);
  const clips = Object.fromEntries(
    Object.entries(next.durations).map(([id, duration]) => [id, { duration }]),
  );
  const base = {
    renderer: 'topos-video',
    id: next.id,
    name: next.name,
    description: next.description,
    canvas: {
      width: CANVAS.width,
      height: CANVAS.height,
      feetY: CANVAS.feetY,
      hitBox: HIT_BOX,
    },
    clips,
    animations: next.animations,
    weights: { idle: 40, turn: 10, move: 10 },
  };
  if (existing === undefined) {
    return base;
  }
  return {
    ...base,
    animations: existing.animations ?? base.animations,
    weights: existing.weights ?? base.weights,
    clips: { ...existing.clips, ...clips },
  };
}

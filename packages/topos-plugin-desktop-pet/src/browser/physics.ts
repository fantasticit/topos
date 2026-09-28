/*
 * 拖拽跟手、甩抛与挤压：逐条移植自 dsh-pet `src/shared/physics.ts`（常量与取值依据同源）。
 * 坐标一律是舞台坐标里桌宠盒左上角的像素；指针轨迹用屏幕坐标，只取差分，常数偏移不影响速度。
 * 本移植只保留单一可活动矩形（参考的多显示器分屏步进与宠物互撞不在范围内）。
 */
import type { PetBounds } from './roam.js';

/** 拖拽弹簧刚度与阻尼：ζ = c / (2√k) ≈ 1.06，过阻尼、不过冲。 */
export const PET_SPRING_K = 200;
export const PET_SPRING_C = 30;
/** 拖拽判定阈值（px）。 */
export const PET_DRAG_THRESHOLD = 5;

const TRAIL_KEEP_MS = 200;
const RELEASE_WINDOW_MS = 150;
const RELEASE_STALE_MS = 150;
const MIN_SPAN_MS = 20;
const SEG_MIN_DT_MS = 8;
const DEAD_ZONE_SPEED = 500;
const MAX_THROW_SPEED = 3600;
const PEAK_WEIGHT = 0.5;
const ACCEL_REF = 8000;
const ACCEL_GAIN_MAX = 0.6;

export const PET_GRAVITY = 1400;
export const PET_RESTITUTION = 0.78;
export const PET_GROUND_FRICTION = 2.5;
const REST_VY = 40;
const REST_VX = 15;
const MAX_STEP_DT = 0.05;

/** 点击挤压：压到 55%，220ms。 */
export const PET_SQUASH_DEPTH = 0.55;
export const PET_SQUASH_MS = 220;
const SQ_SOFT_SPEED = 300;
const SQ_HARD_SPEED = 1500;

export interface PetDragSample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

export interface PetThrowState {
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
}

/** 过阻尼弹簧单轴速度步进；调用方随后 `x += v * dt`。 */
export function petSpringStep(velocity: number, x: number, target: number, dt: number): number {
  return velocity + ((target - x) * PET_SPRING_K - velocity * PET_SPRING_C) * dt;
}

/** 只留最近 200ms 的轨迹。 */
export function trimPetTrail(trail: readonly PetDragSample[], now: number): PetDragSample[] {
  const cutoff = now - TRAIL_KEEP_MS;
  return trail.filter((sample) => sample.t >= cutoff);
}

function softClampSpeed(speed: number): number {
  return speed <= 0 ? 0 : MAX_THROW_SPEED * (1 - Math.exp(-speed / MAX_THROW_SPEED));
}

function segmentSpeeds(window: readonly PetDragSample[]): { speed: number; tEnd: number }[] {
  const speeds: { speed: number; tEnd: number }[] = [];
  let previous = window[0];
  for (const sample of window.slice(1)) {
    if (previous === undefined) {
      break;
    }
    const dt = sample.t - previous.t;
    if (dt >= SEG_MIN_DT_MS) {
      speeds.push({
        speed: (Math.hypot(sample.x - previous.x, sample.y - previous.y) / dt) * 1000,
        tEnd: sample.t,
      });
      previous = sample;
    }
  }
  return speeds;
}

function accelerationGain(speeds: readonly { speed: number; tEnd: number }[]): number {
  const first = speeds[0];
  const last = speeds[speeds.length - 1];
  if (speeds.length < 2 || first === undefined || last === undefined) {
    return 1;
  }
  const accel =
    (last.speed - first.speed) / Math.max((last.tEnd - first.tEnd) / 1000, MIN_SPAN_MS / 1000);
  return 1 + Math.min(Math.max(accel, 0) / ACCEL_REF, 1) * ACCEL_GAIN_MAX;
}

/**
 * 由指针轨迹估算松手初速（px/s）。方向取窗口首末端点；大小取端点均值与分段峰值各半，
 * 末段仍在加速时放大，软上限封顶。返回 `null` 表示轻放（不抛）。
 */
export function estimatePetReleaseVelocity(
  trail: readonly PetDragSample[],
  now: number,
): { readonly vx: number; readonly vy: number } | null {
  const last = trail[trail.length - 1];
  if (last === undefined || now - last.t > RELEASE_STALE_MS) {
    return null;
  }
  const window = trail.filter((sample) => now - sample.t <= RELEASE_WINDOW_MS);
  const start = window[0];
  const end = window[window.length - 1];
  if (start === undefined || end === undefined || end.t - start.t < MIN_SPAN_MS) {
    return null;
  }
  const span = end.t - start.t;
  const baseVx = ((end.x - start.x) / span) * 1000;
  const baseVy = ((end.y - start.y) / span) * 1000;
  const baseSpeed = Math.hypot(baseVx, baseVy);
  if (baseSpeed < 1e-6) {
    return null;
  }
  const speeds = segmentSpeeds(window);
  const peak = speeds.length > 0 ? Math.max(...speeds.map((one) => one.speed)) : baseSpeed;
  const raw = ((1 - PEAK_WEIGHT) * baseSpeed + PEAK_WEIGHT * peak) * accelerationGain(speeds);
  const speed = softClampSpeed(raw);
  if (speed < DEAD_ZONE_SPEED) {
    return null;
  }
  return { vx: (baseVx / baseSpeed) * speed, vy: (baseVy / baseSpeed) * speed };
}

/** 抛体单步：重力、撞边反弹、落地摩擦。`atRest` 为真时调用方停止循环。 */
export function stepPetThrow(
  state: PetThrowState,
  dtRaw: number,
  bounds: PetBounds,
): PetThrowState & {
  readonly bounced: boolean;
  readonly grounded: boolean;
  readonly atRest: boolean;
} {
  const dt = Math.min(Math.max(dtRaw, 0), MAX_STEP_DT);
  let { x, y, vx, vy } = state;
  vy += PET_GRAVITY * dt;
  x += vx * dt;
  y += vy * dt;
  let bounced = false;
  if (x < bounds.minX || x > bounds.maxX) {
    x = x < bounds.minX ? bounds.minX : bounds.maxX;
    vx = (x === bounds.minX ? 1 : -1) * Math.abs(vx) * PET_RESTITUTION;
    bounced = true;
  }
  if (y < bounds.minY) {
    y = bounds.minY;
    vy = Math.abs(vy) * PET_RESTITUTION;
    bounced = true;
  } else if (y >= bounds.maxY) {
    y = bounds.maxY;
    vx *= Math.max(0, 1 - PET_GROUND_FRICTION * dt);
    vy = Math.abs(vy) < REST_VY ? 0 : -Math.abs(vy) * PET_RESTITUTION;
    bounced = true;
  }
  const grounded = y >= bounds.maxY - 1;
  const atRest =
    (grounded && Math.abs(vy) < 1 && Math.abs(vx) < REST_VX) ||
    (bounced && Math.hypot(vx, vy) < REST_VY && Math.abs(vy) < 1);
  return { x, y, vx, vy, bounced, grounded, atRest };
}

/** 落地冲击速度 → 挤压深度（轻落 0.8，重砸 0.55）。 */
export function petLandingSquash(impactSpeed: number): number {
  const t = Math.min(
    Math.max((Math.abs(impactSpeed) - SQ_SOFT_SPEED) / (SQ_HARD_SPEED - SQ_SOFT_SPEED), 0),
    1,
  );
  return Math.min(0.8, 1 - t * (1 - PET_SQUASH_DEPTH));
}

/** 挤压曲线：前 45% ease-in 下压，后段 easeOutBack 回弹并略微过冲（上限 1.12）。 */
export function petSquashScale(progress: number, depth = PET_SQUASH_DEPTH): number {
  const u = Math.max(0, Math.min(1, progress));
  if (u < 0.45) {
    const p = u / 0.45;
    return 1 - (1 - depth) * p * p;
  }
  const p = (u - 0.45) / 0.55;
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const eased = 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
  return Math.min(1.12, depth + (1 - depth) * Math.max(eased, 0));
}

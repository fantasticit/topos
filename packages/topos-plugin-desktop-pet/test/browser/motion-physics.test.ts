import { describe, expect, it } from 'vitest';

import {
  estimatePetReleaseVelocity,
  PET_GRAVITY,
  petLandingSquash,
  petSpringStep,
  petSquashScale,
  stepPetThrow,
  trimPetTrail,
  type PetDragSample,
} from '@/browser/physics.js';
import { planPetRoam, petRoamPosition } from '@/browser/roam.js';

const BOUNDS = { minX: 0, maxX: 1000, minY: 0, maxY: 500 };

describe('漫游规划', () => {
  it('朝当前方向走，距离在 1.2–2.4 倍身宽之间', () => {
    const plan = planPetRoam({ x: 400, bounds: BOUNDS, width: 100, facing: 'right', roll: 0 });
    expect(plan).toMatchObject({ fromX: 400, toX: 520, facing: 'right' });
    const far = planPetRoam({ x: 400, bounds: BOUNDS, width: 100, facing: 'left', roll: 1 });
    expect(far).toMatchObject({ toX: 160, facing: 'left' });
  });

  it('前方放不下就掉头', () => {
    const plan = planPetRoam({ x: 950, bounds: BOUNDS, width: 100, facing: 'right', roll: 0 });
    expect(plan).toMatchObject({ toX: 830, facing: 'left' });
  });

  it('两边都放不下返回空', () => {
    const narrow = { ...BOUNDS, maxX: 150 };
    expect(planPetRoam({ x: 75, bounds: narrow, width: 100, facing: 'right', roll: 0 })).toBeNull();
    expect(planPetRoam({ x: 0, bounds: BOUNDS, width: 0, facing: 'right', roll: 0 })).toBeNull();
  });

  it('位置从起点单调走到终点，首尾缓入缓出', () => {
    const plan = { fromX: 0, toX: 200, facing: 'right' as const, durationMs: 2000 };
    const samples = [0, 90, 180, 1000, 1820, 1910, 2000].map((t) => petRoamPosition(plan, t).x);
    expect(samples[0]).toBe(0);
    expect(samples[6]).toBeCloseTo(200, 6);
    samples.slice(1).forEach((x, index) => expect(x).toBeGreaterThan(samples[index] ?? 0));
    expect(samples[1] ?? 0).toBeLessThan((200 * 90) / 2000);
    expect(petRoamPosition(plan, 1999).done).toBe(false);
    expect(petRoamPosition(plan, 2000).done).toBe(true);
  });
});

describe('拖拽弹簧', () => {
  it('朝目标收敛且不过冲', () => {
    let x = 0;
    let v = 0;
    let maximum = 0;
    for (let step = 0; step < 240; step += 1) {
      v = petSpringStep(v, x, 100, 1 / 120);
      x += v / 120;
      maximum = Math.max(maximum, x);
    }
    expect(x).toBeCloseTo(100, 0);
    expect(maximum).toBeLessThanOrEqual(100.5);
  });
});

function sweep(dx: number, dy: number, startAt = 0): PetDragSample[] {
  return Array.from({ length: 11 }, (_value, index) => ({
    t: startAt + index * 10,
    x: dx * index,
    y: dy * index,
  }));
}

describe('松手初速', () => {
  it('快甩给出与轨迹同向的初速', () => {
    const velocity = estimatePetReleaseVelocity(sweep(20, -10), 100);
    expect(velocity).not.toBeNull();
    expect(velocity?.vx ?? 0).toBeGreaterThan(500);
    expect(velocity?.vy ?? 0).toBeLessThan(0);
    expect(Math.hypot(velocity?.vx ?? 0, velocity?.vy ?? 0)).toBeLessThan(3600);
  });

  it('慢拖、停顿后松手与空轨迹都是轻放', () => {
    expect(estimatePetReleaseVelocity(sweep(1, 0), 100)).toBeNull();
    expect(estimatePetReleaseVelocity(sweep(20, 0), 300)).toBeNull();
    expect(estimatePetReleaseVelocity([], 0)).toBeNull();
  });

  it('只保留最近 200ms 的轨迹', () => {
    const trail = sweep(1, 0, 0);
    expect(trimPetTrail(trail, 250).map((sample) => sample.t)).toEqual([50, 60, 70, 80, 90, 100]);
  });
});

describe('抛体步进', () => {
  it('受重力加速下落', () => {
    const next = stepPetThrow({ x: 100, y: 100, vx: 0, vy: 0 }, 0.02, BOUNDS);
    expect(next.vy).toBeCloseTo(PET_GRAVITY * 0.02, 6);
    expect(next.y).toBeGreaterThan(100);
  });

  it('撞墙夹回边界并反向减速', () => {
    const next = stepPetThrow({ x: 995, y: 100, vx: 1000, vy: 0 }, 0.02, BOUNDS);
    expect(next.x).toBe(1000);
    expect(next.vx).toBeLessThan(0);
    expect(Math.abs(next.vx)).toBeLessThan(1000);
    expect(next.bounced).toBe(true);
  });

  it('最终落地静止', () => {
    let state = { x: 500, y: 100, vx: 300, vy: -400 };
    let result = stepPetThrow(state, 0.016, BOUNDS);
    for (let step = 0; step < 2000 && !result.atRest; step += 1) {
      state = result;
      result = stepPetThrow(state, 0.016, BOUNDS);
    }
    expect(result.atRest).toBe(true);
    expect(result.y).toBe(500);
    expect(result.grounded).toBe(true);
  });
});

describe('挤压', () => {
  it('先压到最深再回弹到原高', () => {
    expect(petSquashScale(0)).toBe(1);
    expect(petSquashScale(0.45)).toBeCloseTo(0.55, 2);
    expect(petSquashScale(1)).toBeCloseTo(1, 6);
    expect(Math.max(...[0.7, 0.8, 0.9].map((u) => petSquashScale(u)))).toBeGreaterThan(1);
  });

  it('落地越重压得越深，轻落有下限', () => {
    expect(petLandingSquash(100)).toBe(0.8);
    expect(petLandingSquash(3000)).toBeCloseTo(0.55, 6);
    expect(petLandingSquash(900)).toBeLessThan(0.8);
  });
});

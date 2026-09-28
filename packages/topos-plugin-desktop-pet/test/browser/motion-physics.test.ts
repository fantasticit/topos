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
import { planPetRun } from '@/browser/roam.js';

const BOUNDS = { minX: 0, maxX: 1000, minY: 0, maxY: 500 };

describe('原地跑步', () => {
  it('随机数均匀覆盖左右两个方向与 3–5 个周期', () => {
    const plans = [0, 0.17, 0.34, 0.5, 0.67, 0.84, 0.999].map(planPetRun);
    expect(plans[0]).toEqual({ facing: 'left', cycles: 3 });
    expect(plans[1]).toEqual({ facing: 'right', cycles: 3 });
    expect(plans[6]).toEqual({ facing: 'right', cycles: 5 });
    expect(new Set(plans.map((plan) => plan.facing))).toEqual(new Set(['left', 'right']));
    expect(plans.every((plan) => plan.cycles >= 3 && plan.cycles <= 5)).toBe(true);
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

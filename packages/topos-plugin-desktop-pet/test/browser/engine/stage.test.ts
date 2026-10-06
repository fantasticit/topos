// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import { InlinePetStage, WindowPetStage, type PetWindowGeometry } from '@/browser/engine/stage.js';

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('输入框旁的舞台', () => {
  it('横向以输入区容器为界、身体两侧透明余量可越出，纵向最低回到锚点', () => {
    const container = document.createElement('div');
    const pet = document.createElement('button');
    container.append(pet);
    document.body.append(container);
    vi.spyOn(pet, 'offsetParent', 'get').mockReturnValue(container);
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(rect(100, 0, 800, 600));
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue(rect(700, 400, 100, 100));
    const stage = new InlinePetStage(pet, { x: 0, y: 0 }, () => undefined);

    expect(stage.bounds()).toEqual({ minX: -612, maxX: 112, minY: -392, maxY: 0 });
  });

  it('移动写入 CSS 偏移，落定时交回偏移', () => {
    const pet = document.createElement('button');
    const onSettle = vi.fn();
    const stage = new InlinePetStage(pet, { x: 0, y: 0 }, onSettle);
    stage.moveTo(-12.5, -30);
    stage.settle();

    expect(pet.style.getPropertyValue('--pet-drag-x')).toBe('-12.50px');
    expect(pet.style.getPropertyValue('--pet-drag-y')).toBe('-30.00px');
    expect(onSettle).toHaveBeenCalledWith({ x: -12.5, y: -30 });
  });
});

const GEOMETRY: PetWindowGeometry = {
  window: { x: 300, y: 200, width: 248, height: 292 },
  workArea: { x: 0, y: 25, width: 1440, height: 875 },
};

describe('独立窗口的舞台', () => {
  it('按身体在窗口内的位置换算工作区边界，脚底能踩到工作区底边', async () => {
    const stage = new WindowPetStage(
      { geometry: async () => GEOMETRY, moveTo: async () => true },
      () => rect(28, 18, 192, 192),
    );
    await stage.refresh();

    expect(stage.position()).toEqual({ x: 300, y: 200 });
    const bounds = stage.bounds();
    expect(bounds.minX).toBeCloseTo(-28 - 38.4);
    expect(bounds.maxX).toBeCloseTo(1440 - 220 + 38.4);
    expect(bounds.minY).toBe(25 - 18);
    expect(bounds.maxY).toBe(25 + 875 - 210);
  });

  it('取不到几何时原地不动', () => {
    const stage = new WindowPetStage(
      { geometry: async () => null, moveTo: async () => true },
      () => null,
    );
    const bounds = stage.bounds();
    expect(bounds.minX).toBe(bounds.maxX);
    expect(bounds.minY).toBe(bounds.maxY);
  });

  it('同一时刻只有一条原生移动在路上，完成后只补发最新目标', async () => {
    const pending: (() => void)[] = [];
    const moveTo = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          pending.push(() => resolve(true));
        }),
    );
    const stage = new WindowPetStage({ geometry: async () => GEOMETRY, moveTo }, () => null);
    stage.moveTo(1, 1);
    stage.moveTo(2, 2);
    stage.moveTo(3.4, 3.6);
    expect(moveTo).toHaveBeenCalledTimes(1);
    expect(stage.position()).toEqual({ x: 3.4, y: 3.6 });
    pending.shift()?.();
    await vi.waitFor(() => expect(moveTo).toHaveBeenCalledTimes(2));
    expect(moveTo).toHaveBeenLastCalledWith(3, 4);
  });

  it('指针原点是原生侧已确认的窗口位置，未确认的目标不算', async () => {
    let finish: (moved: boolean) => void = () => undefined;
    const stage = new WindowPetStage(
      {
        geometry: async () => GEOMETRY,
        moveTo: () =>
          new Promise<boolean>((resolve) => {
            finish = resolve;
          }),
      },
      () => null,
    );
    await stage.refresh();
    expect(stage.pointerOrigin()).toEqual({ x: 300, y: 200 });
    stage.moveTo(320, 180);
    expect(stage.pointerOrigin()).toEqual({ x: 300, y: 200 });
    finish(true);
    await vi.waitFor(() => expect(stage.pointerOrigin()).toEqual({ x: 320, y: 180 }));
  });
});

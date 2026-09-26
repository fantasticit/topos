import { act, cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';

const INSTALLED_PET = {
  id: 'test-v2-pet',
  name: '测试宠物',
  description: '测试 v2 动画图集',
  origin: 'user',
  spriteVersionNumber: 2,
  columns: 8,
  rows: 11,
  cellWidth: 192,
  cellHeight: 208,
  spritesheet: 'data:image/webp;base64,UklGRg==',
} as const;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('输入框上的小搭桌宠', () => {
  it('hover、active 与键盘焦点都保持透明背景', () => {
    const css = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../../../src/features/conversation/ui/composer/desktop-pet.module.css',
      ),
      'utf8',
    );

    expect(css).toMatch(/:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:hover,/u);
    expect(css).toMatch(/:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:active,/u);
    expect(css).toMatch(
      /:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:focus-visible\s*\{[^}]*background:\s*transparent/u,
    );
    expect(css).toMatch(/\[data-pet-task-state='working'\] \.particle\s*\{[^}]*pet-particle-rise/u);
    expect(css).toMatch(/\[data-pet-task-state='working'\] \.energyRing\s*\{[^}]*pet-energy-ring/u);
    expect(css).toMatch(/\.energyRing::before\s*\{[^}]*border-right-color/u);
    expect(css).toMatch(/\.energyRing::after\s*\{[^}]*border-top-color:\s*transparent/u);
    expect(css).toMatch(/\.pet\s*\{[^}]*overflow:\s*visible/u);
    expect(css).toMatch(/\.taskFx\s*\{[^}]*overflow:\s*visible/u);
    expect(css).toMatch(
      /\.pet\[data-pet-standalone='true'\] \.taskFx\s*\{[^}]*right:\s*0;[^}]*left:\s*0;[^}]*scale:\s*var\(--pet-fx-counter-scale, 1\)/u,
    );
    expect(css).toMatch(
      /\[data-pet-task-state='working'\] \.taskFx::after\s*\{[^}]*pet-core-flare/u,
    );
    const dataStream = css.match(/@keyframes pet-data-stream\s*\{([\s\S]*?)\n\}/u)?.[1] ?? '';
    expect(dataStream).toContain('background-position:');
    expect(dataStream).toContain('0 -22px');
    expect(dataStream).not.toContain('translateY');
    expect(css).toContain('@keyframes pet-orbit-pulse');
    expect(css).toMatch(/\.workingPreload\s*\{[^}]*display:\s*none/u);
    expect(css).not.toContain('@keyframes pet-working-frame');
    expect(css).not.toContain('repeating-conic-gradient');
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?\.particle,[\s\S]*?animation:\s*none/u,
    );
    expect(css).not.toContain('.image[data-pet-motion=');
    expect(css).not.toContain('.workingSequence[data-pet-motion=');
    expect(css).not.toContain('@keyframes pet-error');
    expect(css).not.toContain('@keyframes pet-head-pat');
    expect(css).toContain(".pet[data-desktop-pet='sleeping'] .reactionFx");
    expect(css).toContain(".pet[data-desktop-pet='curious'] .reactionFx");
  });

  it('独立桌宠放大时用实际盒尺寸承接缩放，并反向约束光效', () => {
    const view = render(<DesktopPet phase="running" standalone scale={4} />);
    const pet = view.getByRole('button');

    expect(pet.getAttribute('data-pet-standalone')).toBe('true');
    expect(pet.style.width).toBe('768px');
    expect(pet.style.scale).toBe('1');
    expect(Number(pet.style.getPropertyValue('--pet-fx-counter-scale'))).toBeCloseTo(0.25);
  });

  it('按触摸位置响应不同动作，并在任务完成后坐下', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');
    expect(pet.getAttribute('data-pet-id')).toBe('xiaoda-v1');
    expect(pet.getAttribute('data-pet-version')).toBe('1');
    expect(pet.getAttribute('data-pet-task-state')).toBe('idle');
    expect(pet.getAttribute('data-pet-placement')).toBe('right');

    fireEvent.pointerEnter(pet, { clientX: 50, clientY: 50 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.pointerMove(pet, { clientX: 16, clientY: 16 });
    fireEvent.pointerMove(pet, { clientX: 86, clientY: 56 });
    fireEvent.pointerMove(pet, { clientX: 50, clientY: 88 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.click(pet, { clientX: 16, clientY: 16, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('ear-rub');
    expect(pet.style.getPropertyValue('--pet-touch-x')).toBe('16%');
    fireEvent.pointerMove(pet, { clientX: 86, clientY: 56 });
    fireEvent.pointerMove(pet, { clientX: 50, clientY: 88 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('ear-rub');

    act(() => vi.advanceTimersByTime(2_280));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.click(pet, { clientX: 42, clientY: 3, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('head-pat');

    fireEvent.click(pet, { clientX: 86, clientY: 56, detail: 1 });
    fireEvent.click(pet, { clientX: 50, clientY: 66, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('head-pat');

    act(() => vi.advanceTimersByTime(2_280));
    expect(pet.getAttribute('data-desktop-pet')).toBe('tail-chase');
    act(() => vi.advanceTimersByTime(2_280));
    expect(pet.getAttribute('data-desktop-pet')).toBe('belly-bounce');
    expect(pet.querySelectorAll('[data-pet-frame="true"]')).toHaveLength(6);
    expect(pet.querySelector('[data-pet-poster="true"]')).not.toBeNull();
    expect(
      pet
        .querySelector('[data-pet-motion="belly-bounce"]')
        ?.getAttribute('data-pet-frame-duration'),
    ).toBe('380');
    expect(
      pet.querySelector('[data-pet-motion="belly-bounce"]')?.getAttribute('data-pet-frames-ready'),
    ).toBe('false');
    pet.querySelectorAll('[data-pet-frame="true"]').forEach((frame) => fireEvent.load(frame));
    expect(
      pet.querySelector('[data-pet-motion="belly-bounce"]')?.getAttribute('data-pet-frames-ready'),
    ).toBe('true');
    expect(pet.querySelectorAll('[data-pet-active-frame]')).toHaveLength(1);
    act(() => vi.advanceTimersByTime(2_280));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.doubleClick(pet, { clientX: 50, clientY: 50, detail: 2 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('dash');
    expect(pet.querySelectorAll('[data-pet-frame="true"]')).toHaveLength(6);
    expect(pet.querySelector('[data-pet-poster="true"]')).toBeNull();
    expect(
      pet.querySelector('[data-pet-motion="dash"]')?.getAttribute('data-pet-frame-duration'),
    ).toBe('380');
    expect(pet.querySelectorAll('[data-pet-active-frame]')).toHaveLength(1);
    act(() => vi.advanceTimersByTime(2_280));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.pointerLeave(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    act(() => vi.advanceTimersByTime(500));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    fireEvent.pointerEnter(pet, { clientX: 50, clientY: 50 });
    act(() => vi.advanceTimersByTime(700));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    fireEvent.pointerLeave(pet);
    act(() => vi.advanceTimersByTime(700));
    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');

    fireEvent.click(pet, { clientX: 50, clientY: 88, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('foot-tickle');
    act(() => vi.advanceTimersByTime(2_280));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    fireEvent.pointerLeave(pet);
    act(() => vi.advanceTimersByTime(700));

    view.rerender(<DesktopPet phase="running" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('working');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    expect(
      pet.querySelector('[data-pet-motion="working"]')?.getAttribute('data-pet-frame-duration'),
    ).toBe('380');
    const workingFrames = Array.from(pet.querySelectorAll('[data-pet-frame="true"]'));
    expect(workingFrames).toHaveLength(6);
    expect(
      workingFrames.every((frame) => frame.getAttribute('src')?.includes('xiaoda-pet-working-')),
    ).toBe(true);
    expect(pet.querySelector('[data-pet-poster="true"]')).toBeNull();
    expect(pet.querySelectorAll('[data-pet-active-frame]')).toHaveLength(1);
    const activeFrame = pet.querySelector('[data-pet-active-frame]')?.getAttribute('src');
    act(() => vi.advanceTimersByTime(380));
    expect(pet.querySelector('[data-pet-active-frame]')?.getAttribute('src')).not.toBe(activeFrame);
    expect(pet.querySelectorAll('[data-pet-active-frame]')).toHaveLength(1);

    fireEvent.click(pet, { clientX: 14, clientY: 58, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    fireEvent.pointerLeave(pet);
    act(() => vi.advanceTimersByTime(700));

    view.rerender(<DesktopPet phase="idle" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    act(() => vi.advanceTimersByTime(2_280));
    expect(pet.getAttribute('data-desktop-pet')).toBe('sitting');
    expect(pet.querySelector('img')?.getAttribute('src')).toContain('xiaoda-pet-sitting');
  });

  it('连续点击不会中断当前动作，相同动作也会逐个完整播放', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.click(pet, { clientX: 50, clientY: 52, detail: 1 });
    const firstMotion = pet.querySelector('img');
    fireEvent.click(pet, { clientX: 50, clientY: 52, detail: 1 });

    expect(pet.getAttribute('data-desktop-pet')).toBe('face-poke');
    act(() => vi.advanceTimersByTime(2_280));
    const secondMotion = pet.querySelector('img');
    expect(pet.getAttribute('data-desktop-pet')).toBe('face-poke');
    expect(secondMotion).not.toBe(firstMotion);

    act(() => vi.advanceTimersByTime(2_280));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
  });

  it('阶段更新不会打断当前动作，相同动作也会逐帧完整排队播放', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.click(pet, { clientX: 14, clientY: 58, detail: 1 });
    fireEvent.click(pet, { clientX: 14, clientY: 58, detail: 1 });
    view.rerender(<DesktopPet phase="running" pet={INSTALLED_PET} />);

    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    act(() => vi.advanceTimersByTime(380 * 3));
    expect(pet.querySelector('[data-pet-frame-index]')?.getAttribute('data-pet-frame-index')).toBe(
      '3',
    );
    act(() => vi.advanceTimersByTime(380));
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(pet.querySelector('[data-pet-frame-index]')?.getAttribute('data-pet-frame-index')).toBe(
      '0',
    );
    act(() => vi.advanceTimersByTime(380 * 3));
    expect(pet.querySelector('[data-pet-frame-index]')?.getAttribute('data-pet-frame-index')).toBe(
      '3',
    );
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    act(() => vi.advanceTimersByTime(380));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
  });

  it('旧版动作会等待帧图就绪，并在末帧完整停留后结束', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.click(pet, { clientX: 50, clientY: 66, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('belly-bounce');
    act(() => vi.advanceTimersByTime(10_000));
    expect(pet.getAttribute('data-desktop-pet')).toBe('belly-bounce');

    pet.querySelectorAll('[data-pet-frame="true"]').forEach((frame) => fireEvent.load(frame));
    act(() => vi.advanceTimersByTime(380 * 5));
    expect(pet.getAttribute('data-desktop-pet')).toBe('belly-bounce');
    act(() => vi.advanceTimersByTime(380));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
  });

  it('v2 宠物按每行动画的实际帧数循环，不会进入透明尾格', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const sprite = () => pet.querySelector('[data-pet-frame-index]') as HTMLElement;

    expect(pet.getAttribute('title')).toBe('测试宠物 · 随时待命');
    expect(pet.getAttribute('aria-label')).toContain('测试宠物：随时待命');
    expect(sprite().style.backgroundSize).toBe('calc(800% + 8px) calc(1100% + 11px)');
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('0');

    view.rerender(<DesktopPet phase="running" pet={INSTALLED_PET} />);
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('7');
    expect(sprite().getAttribute('data-pet-frame-count')).toBe('6');
    expect(sprite().getAttribute('data-pet-frame-duration')).toBe('380');
    act(() => vi.advanceTimersByTime(380 * 5));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('5');
    expect(sprite().style.backgroundPosition.split(' ')[0]).toBe(`${String((5 / 7) * 100)}%`);

    act(() => vi.advanceTimersByTime(380));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');

    fireEvent.click(pet, { clientX: 14, clientY: 58, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('3');
    expect(sprite().getAttribute('data-pet-frame-duration')).toBe('380');
    expect(sprite().getAttribute('data-pet-frame-count')).toBe('4');
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');
    fireEvent.click(pet, { clientX: 42, clientY: 3, detail: 1 });
    act(() => vi.advanceTimersByTime(380 * 3));
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('3');
    act(() => vi.advanceTimersByTime(380));
    expect(pet.getAttribute('data-desktop-pet')).toBe('head-pat');
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('8');
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');
    act(() => vi.advanceTimersByTime(380 * 6));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('8');
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');
  });

  it('没有任务也没有互动时停在待机首帧，任务结束后坐下、睡着也保持静止', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />);
    const pet = view.getByRole('button');
    const frame = () =>
      pet.querySelector('[data-pet-frame-index]')?.getAttribute('data-pet-frame-index');
    const row = () =>
      pet.querySelector('[data-pet-frame-index]')?.getAttribute('data-pet-sprite-row');

    act(() => vi.advanceTimersByTime(10_000));
    expect([row(), frame()]).toEqual(['0', '0']);

    view.rerender(<DesktopPet phase="running" pet={INSTALLED_PET} />);
    act(() => vi.advanceTimersByTime(380 * 2));
    expect([row(), frame()]).toEqual(['7', '2']);

    view.rerender(<DesktopPet phase="idle" pet={INSTALLED_PET} />);
    expect(pet.getAttribute('data-pet-task-state')).toBe('sitting');
    expect([row(), frame()]).toEqual(['0', '0']);
    act(() => vi.advanceTimersByTime(3_000));
    expect([row(), frame()]).toEqual(['0', '0']);

    act(() => vi.advanceTimersByTime(10_000));
    expect(pet.getAttribute('data-pet-task-state')).toBe('sleeping');
    expect([row(), frame()]).toEqual(['0', '0']);
  });

  it('空闲时触摸，动作播完后回到待机首帧并保持静止', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const sprite = () => pet.querySelector('[data-pet-frame-index]') as HTMLElement;
    const at = () => [
      sprite().getAttribute('data-pet-sprite-row'),
      sprite().getAttribute('data-pet-frame-index'),
    ];

    fireEvent.click(pet, { clientX: 14, clientY: 58, detail: 1 });
    fireEvent.pointerLeave(pet);
    act(() => vi.advanceTimersByTime(380 * 2));
    expect(at()).toEqual(['3', '2']);

    act(() => vi.advanceTimersByTime(10_000));
    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');
    // 以半帧为步长连续采样：任何循环都会在一帧时长内换帧。
    const samples = Array.from({ length: 12 }, () => {
      act(() => vi.advanceTimersByTime(260));
      return at().join(':');
    });
    expect(new Set(samples)).toEqual(new Set(['0:0']));
  });

  it('系统减少动态效果时固定在宠物自身动作的第一帧', () => {
    vi.useFakeTimers();
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    });
    const view = render(<DesktopPet phase="running" pet={INSTALLED_PET} />);
    const sprite = view.getByRole('button').querySelector('[data-pet-frame-index]');

    expect(sprite?.getAttribute('data-pet-sprite-row')).toBe('7');
    act(() => vi.advanceTimersByTime(380 * 8));
    expect(sprite?.getAttribute('data-pet-frame-index')).toBe('0');
  });

  it('任务完成后先坐下，再安静睡着', () => {
    vi.useFakeTimers();
    try {
      const view = render(<DesktopPet phase="running" />);
      const pet = view.getByRole('button');

      view.rerender(<DesktopPet phase="idle" />);
      expect(pet.getAttribute('data-desktop-pet')).toBe('sitting');

      act(() => vi.advanceTimersByTime(5_000));
      expect(pet.getAttribute('data-desktop-pet')).toBe('sleeping');
      expect(pet.querySelector('img')?.getAttribute('src')).toContain('xiaoda-pet-sitting');
    } finally {
      vi.useRealTimers();
    }
  });

  it('超过移动阈值后进入拖拽，停在安全偏移且不再触发点击动作', () => {
    const view = render(<DesktopPet phase="idle" />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 500,
      top: 120,
      right: 620,
      bottom: 224,
      width: 120,
      height: 104,
      x: 500,
      y: 120,
      toJSON: () => ({}),
    });

    pointer(pet, 'pointerDown', { x: 560, y: 170 });
    pointer(pet, 'pointerMove', { x: 480, y: 90 });

    expect(pet.getAttribute('data-pet-dragging')).toBe('true');
    expect(pet.style.getPropertyValue('--pet-drag-x')).toBe('-80px');
    expect(pet.style.getPropertyValue('--pet-drag-y')).toBe('-80px');

    pointer(pet, 'pointerUp', { x: 480, y: 90 });
    fireEvent.click(pet, { clientX: 50, clientY: 50, detail: 1 });

    expect(pet.getAttribute('data-pet-dragging')).toBeNull();
    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');
  });
});

function pointer(
  target: HTMLElement,
  type: 'pointerDown' | 'pointerMove' | 'pointerUp',
  point: { readonly x: number; readonly y: number },
): void {
  const event = createEvent[type](target);
  Object.defineProperties(event, {
    button: { value: 0 },
    clientX: { value: point.x },
    clientY: { value: point.y },
    pointerId: { value: 1 },
  });
  fireEvent(target, event);
}

describe('桌宠图集清晰度', () => {
  const HD_PET = { ...INSTALLED_PET, hdSpritesheet: '/assets/pets/hd/test-v2-pet.webp' };
  /** 真正决定加载哪张图的是精灵的背景图，断言直接落在它上面。 */
  const loadedSheet = (view: ReturnType<typeof render>) =>
    (view.getByRole('button').querySelector('[data-pet-frame-index]') as HTMLElement).style
      .backgroundImage;

  it('启用的桌宠加载高清图集', () => {
    expect(loadedSheet(render(<DesktopPet phase="idle" pet={HD_PET} />))).toContain(
      HD_PET.hdSpritesheet,
    );
  });

  it('设置页预览仍用常规图集，避免多只宠物同时解码高清大图', () => {
    expect(loadedSheet(render(<DesktopPet phase="idle" preview pet={HD_PET} />))).toContain(
      INSTALLED_PET.spritesheet,
    );
  });

  it('没有高清图集的宠物回退到常规图集', () => {
    expect(loadedSheet(render(<DesktopPet phase="idle" pet={INSTALLED_PET} />))).toContain(
      INSTALLED_PET.spritesheet,
    );
  });
});

describe('桌宠主题光效', () => {
  const AURA_PET = {
    ...INSTALLED_PET,
    origin: 'builtin' as const,
    aura: {
      halo: '/assets/pets/aura/test-v2-pet-halo.webp',
      particles: '/assets/pets/aura/test-v2-pet-particles.webp',
    },
  };
  const auraOf = (view: ReturnType<typeof render>) =>
    view.getByRole('button').querySelector('[data-pet-aura]') as HTMLElement | null;
  const petCss = () =>
    readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../../../src/features/conversation/ui/composer/desktop-pet.module.css',
      ),
      'utf8',
    );

  it.each([
    ['idle', 'off'],
    ['running', 'on'],
    ['queued', 'on'],
    ['needs-input', 'off'],
    ['error', 'off'],
  ] as const)('会话阶段为 %s 时光效为 %s', (phase, expected) => {
    expect(
      auraOf(render(<DesktopPet phase={phase} pet={AURA_PET} />))?.getAttribute('data-pet-aura'),
    ).toBe(expected);
  });

  it('任务结束回到空闲时熄灭', () => {
    const view = render(<DesktopPet phase="running" pet={AURA_PET} />);
    view.rerender(<DesktopPet phase="idle" pet={AURA_PET} />);
    expect(auraOf(view)?.getAttribute('data-pet-aura')).toBe('off');
  });

  it('熄灭时动画冻结在当前帧淡出，而不是被撤掉', () => {
    const css = petCss();
    const onRules = css.match(/\.themeAura\[data-pet-aura='on'\][^{]*\{[^}]*\}/gu) ?? [];

    expect(css).toMatch(/\n\.auraHalo\s*\{[^}]*animation:[^;]*\bpaused;/u);
    expect(css).toMatch(/\n\.auraParticles\s*\{[^}]*animation:[^;]*\bpaused;/u);
    expect(onRules.join('\n')).toMatch(/animation-play-state:\s*running/u);
    onRules.forEach((rule) => expect(rule).not.toMatch(/\banimation(-name)?:/u));
  });

  it('光晕与两份错开的粒子都使用该宠物自己的主题素材', () => {
    const aura = auraOf(render(<DesktopPet phase="running" pet={AURA_PET} />));
    const halo = aura?.querySelector('[data-pet-aura-layer="halo"]') as HTMLElement;
    const particles = Array.from(
      aura?.querySelectorAll('[data-pet-aura-layer="particles"]') ?? [],
    ) as HTMLElement[];

    expect(halo.style.backgroundImage).toContain(AURA_PET.aura.halo);
    expect(particles).toHaveLength(2);
    particles.forEach((layer) =>
      expect(layer.style.backgroundImage).toContain(AURA_PET.aura.particles),
    );
  });

  it('互动动作播放期间点亮，播完后熄灭', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" pet={AURA_PET} />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.click(pet, { clientX: 16, clientY: 16, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('ear-rub');
    expect(auraOf(view)?.getAttribute('data-pet-aura')).toBe('on');

    act(() => vi.advanceTimersByTime(10_000));
    // 指针仍停在宠物上，播完回到悬停；悬停不是互动，光效熄灭。
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    expect(auraOf(view)?.getAttribute('data-pet-aura')).toBe('off');
  });

  it('设置页预览不显示主题光效', () => {
    expect(auraOf(render(<DesktopPet phase="running" preview pet={AURA_PET} />))).toBeNull();
  });

  it('没有主题光效的宠物不渲染光效层，也不隐藏通用任务光效', () => {
    const view = render(<DesktopPet phase="running" pet={INSTALLED_PET} />);

    expect(auraOf(view)).toBeNull();
    expect(view.getByRole('button').getAttribute('data-pet-themed')).toBeNull();
  });

  it('有主题光效的宠物隐藏通用任务光效，二者不同时出现', () => {
    const view = render(<DesktopPet phase="running" pet={AURA_PET} />);

    expect(view.getByRole('button').getAttribute('data-pet-themed')).toBe('true');
    expect(petCss()).toMatch(/\.pet\[data-pet-themed='true'\] \.taskFx\s*\{[^}]*display:\s*none/u);
  });

  it('减少动态效果时只保留静态光晕，不播放呼吸、上浮与过渡', () => {
    const reduced =
      petCss().match(/@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/u)?.[1] ?? '';

    expect(reduced).toMatch(/\.auraParticles\s*\{[^}]*display:\s*none/u);
    const halo = reduced.match(/\.auraHalo\s*\{([^}]*)\}/gu) ?? [];
    expect(halo).toHaveLength(1);
    expect(halo[0]).toMatch(/animation:\s*none/u);
    expect(halo[0]).toMatch(/opacity:\s*0\.8;/u);
    expect(reduced).toMatch(/\.themeAura\s*\{[^}]*transition:\s*none/u);
  });

  it('光效层不接收指针事件', () => {
    expect(petCss()).toMatch(/\.themeAura\s*\{[^}]*pointer-events:\s*none/u);
  });
});

describe('桌宠补帧', () => {
  /** jsdom 不真正加载图片：记录被请求的条带，由用例决定何时「加载完成」。 */
  const requested: string[] = [];
  const loaders = new Map<string, () => void>();
  const failers = new Map<string, () => void>();
  class ControlledImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(url: string) {
      requested.push(url);
      loaders.set(url, () => this.onload?.());
      failers.set(url, () => this.onerror?.());
    }
  }
  let suite = 0;
  const smoothPet = () => {
    suite += 1;
    return {
      ...INSTALLED_PET,
      origin: 'builtin' as const,
      smoothRows: Array.from(
        { length: 9 },
        (_, row) => `/smooth/${String(suite)}/row-${String(row)}.webp`,
      ),
    };
  };
  const load = (url: string) => act(() => loaders.get(url)?.());
  const spriteOf = (view: ReturnType<typeof render>) =>
    view.getByRole('button').querySelector('[data-pet-frame-index]') as HTMLElement;

  beforeEach(() => {
    requested.length = 0;
    loaders.clear();
    failers.clear();
    vi.stubGlobal('Image', ControlledImage);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('条带就绪前按原有帧数播放，就绪后以 3 倍帧、三分之一单帧时长循环', () => {
    vi.useFakeTimers();
    const pet = smoothPet();
    const view = render(<DesktopPet phase="running" pet={pet} />);
    const sprite = () => spriteOf(view);

    expect(sprite().getAttribute('data-pet-frame-count')).toBe('6');
    expect(sprite().getAttribute('data-pet-frame-duration')).toBe('380');
    expect(sprite().style.backgroundImage).toContain(pet.spritesheet);

    load(pet.smoothRows[7] as string);
    expect(sprite().getAttribute('data-pet-frame-count')).toBe('18');
    expect(sprite().getAttribute('data-pet-frame-duration')).toBe('127');
    expect(sprite().style.backgroundImage).toContain(pet.smoothRows[7]);
    act(() => vi.advanceTimersByTime(127 * 9));
    expect(sprite().style.backgroundPosition.split(' ')[0]).toBe(`${String((9 / 17) * 100)}%`);
    act(() => vi.advanceTimersByTime(127 * 8));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('17');
    expect(sprite().style.backgroundPosition.split(' ')[0]).toBe('100%');
    act(() => vi.advanceTimersByTime(127));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');
  });

  it('互动动作补帧后播到最后一个原帧为止再回到静止', () => {
    vi.useFakeTimers();
    const pet = smoothPet();
    const view = render(<DesktopPet phase="idle" pet={pet} />);
    const button = view.getByRole('button');
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    load(pet.smoothRows[3] as string);

    fireEvent.click(button, { clientX: 14, clientY: 58, detail: 1 });
    expect(button.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(spriteOf(view).getAttribute('data-pet-frame-count')).toBe('10');
    act(() => vi.advanceTimersByTime(127 * 9));
    expect(spriteOf(view).getAttribute('data-pet-frame-index')).toBe('9');
    expect(button.getAttribute('data-desktop-pet')).toBe('hand-five');
    act(() => vi.advanceTimersByTime(127));
    expect(button.getAttribute('data-desktop-pet')).not.toBe('hand-five');
  });

  it('设置页预览与减少动态效果时不加载补帧条带', () => {
    const pet = smoothPet();
    render(<DesktopPet phase="running" preview pet={pet} />);
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
      media: '(prefers-reduced-motion: reduce)',
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    });
    render(<DesktopPet phase="running" pet={pet} />);

    expect(requested).toEqual([]);
  });

  it('没有补帧条带的宠物（例如用户安装的）按原有帧数播放', () => {
    const view = render(<DesktopPet phase="running" pet={INSTALLED_PET} />);

    expect(requested).toEqual([]);
    expect(spriteOf(view).getAttribute('data-pet-frame-count')).toBe('6');
  });

  it('条带加载失败时静默保持原有帧数', () => {
    const pet = smoothPet();
    const view = render(<DesktopPet phase="running" pet={pet} />);
    expect(requested).toContain(pet.smoothRows[7]);
    act(() => failers.get(pet.smoothRows[7] as string)?.());

    expect(spriteOf(view).getAttribute('data-pet-frame-count')).toBe('6');
    expect(spriteOf(view).style.backgroundImage).toContain(pet.spritesheet);
  });
});

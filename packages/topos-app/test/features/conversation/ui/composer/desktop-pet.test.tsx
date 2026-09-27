import { act, cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Profiler } from 'react';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { DESKTOP_PET_KEY_POSE_FRAME_DURATION } from '@/features/conversation/model/desktop-pet-motion.js';

const LEGACY_FRAME_DURATION = 1_520;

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

const VIDEO_ACTION_IDS = [
  'idle',
  'run-right',
  'run-left',
  'wave',
  'jump',
  'failed',
  'waiting',
  'working',
  'review',
] as const;

const VIDEO_PET = {
  ...INSTALLED_PET,
  id: 'test-video-pet',
  videoMotion: {
    schemaVersion: 1,
    renderer: 'topos-video-v1',
    actions: VIDEO_ACTION_IDS.map((id, row) => ({
      id,
      row,
      src: `/motion/${id}.webm`,
      poster: `/motion/${id}.webp`,
    })),
  },
} as const;

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('输入框上的小搭桌宠', () => {
  it('拖动位置直接写入 DOM，同方向连续 pointermove 不逐帧触发 React 提交', () => {
    const commits: string[] = [];
    const view = render(
      <Profiler id="pet" onRender={(_id, phase) => commits.push(phase)}>
        <DesktopPet phase="idle" pet={INSTALLED_PET} />
      </Profiler>,
    );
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

    pointer(pet, 'pointerDown', { x: 20, y: 20 });
    pointer(pet, 'pointerMove', { x: 32, y: 20 });
    const commitsAfterDirection = commits.length;
    for (let x = 34; x <= 70; x += 2) {
      pointer(pet, 'pointerMove', { x, y: 20 });
    }

    expect(commits).toHaveLength(commitsAfterDirection);
    expect(pet.style.getPropertyValue('--pet-drag-x')).toBe('50px');
    pointer(pet, 'pointerUp', { x: 70, y: 20 });
    expect(commits.length).toBeGreaterThan(commitsAfterDirection);
  });

  it('具备透明视频动作时只创建双视频槽，不再创建 WebGL 逐帧播放器', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
    );
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const view = render(<DesktopPet phase="running" pet={VIDEO_PET} />);
    const pet = view.getByRole('button');
    const deck = pet.querySelector('[data-pet-renderer="video-deck"]');
    const videos = pet.querySelectorAll('video');

    expect(deck?.getAttribute('data-pet-video-action')).toBe('run-right');
    expect(videos).toHaveLength(2);
    expect(pet.querySelector('canvas')).toBeNull();
    expect(videos[0]?.getAttribute('src')).toBe('/motion/run-right.webm');
    expect(videos[1]?.getAttribute('src')).toBeNull();

    fireEvent.loadedData(videos[0] as HTMLVideoElement);
    expect(videos[0]?.getAttribute('data-pet-video-front')).toBe('true');
  });

  it('WKWebView 不支持 WebM alpha 时改用透明图集，不渲染黑色视频画布', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh) AppleWebKit/620.1 Safari/620.1',
    );

    const view = render(<DesktopPet phase="running" pet={VIDEO_PET} />);
    const pet = view.getByRole('button');

    expect(pet.querySelector('[data-pet-renderer="video-deck"]')).toBeNull();
    expect(pet.querySelector('[data-pet-renderer="webgl"]')).not.toBeNull();
    expect(pet.querySelector('[data-pet-renderer="dom-fallback"]')).not.toBeNull();
  });

  it('WKWebView 图集降级使用完整往返序列和每秒三姿势节拍', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh) AppleWebKit/620.1 Safari/620.1',
    );
    const view = render(<DesktopPet phase="idle" pet={VIDEO_PET} />);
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

    fireEvent.click(pet, { clientX: 50, clientY: 50, detail: 1 });
    const fallback = pet.querySelector('[data-pet-renderer="dom-fallback"]');
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(fallback?.getAttribute('data-pet-frame-count')).toBe('6');
    expect(Number(fallback?.getAttribute('data-pet-frame-duration'))).toBeCloseTo(1_000 / 3);
  });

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

  it('按左右与中心区域响应独立动作，并在任务完成后坐下', () => {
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
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');
    expect(pet.style.getPropertyValue('--pet-touch-x')).toBe('16%');
    fireEvent.pointerMove(pet, { clientX: 86, clientY: 56 });
    fireEvent.pointerMove(pet, { clientX: 50, clientY: 88 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');

    pet.querySelectorAll('[data-pet-frame="true"]').forEach((frame) => fireEvent.load(frame));
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION * 7));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.click(pet, { clientX: 42, clientY: 3, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');

    fireEvent.click(pet, { clientX: 86, clientY: 56, detail: 1 });
    fireEvent.click(pet, { clientX: 50, clientY: 66, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('belly-bounce');
    expect(pet.querySelectorAll('[data-pet-frame="true"]')).toHaveLength(6);
    expect(pet.querySelector('[data-pet-poster="true"]')).toBeNull();
    expect(
      pet
        .querySelector('[data-pet-motion="belly-bounce"]')
        ?.getAttribute('data-pet-frame-duration'),
    ).toBe(String(LEGACY_FRAME_DURATION));
    expect(
      pet.querySelector('[data-pet-motion="belly-bounce"]')?.getAttribute('data-pet-frames-ready'),
    ).toBe('true');
    pet.querySelectorAll('[data-pet-frame="true"]').forEach((frame) => fireEvent.load(frame));
    expect(
      pet.querySelector('[data-pet-motion="belly-bounce"]')?.getAttribute('data-pet-frames-ready'),
    ).toBe('true');
    expect(pet.querySelectorAll('[data-pet-active-frame]')).toHaveLength(1);
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION * 6));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.doubleClick(pet, { clientX: 50, clientY: 50, detail: 2 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('dash');
    expect(pet.querySelectorAll('[data-pet-frame="true"]')).toHaveLength(6);
    expect(pet.querySelector('[data-pet-poster="true"]')).toBeNull();
    expect(
      pet.querySelector('[data-pet-motion="dash"]')?.getAttribute('data-pet-frame-duration'),
    ).toBe(String(LEGACY_FRAME_DURATION));
    expect(pet.querySelectorAll('[data-pet-active-frame]')).toHaveLength(1);
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION * 6));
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
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION * 6));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    fireEvent.pointerLeave(pet);
    act(() => vi.advanceTimersByTime(700));

    view.rerender(<DesktopPet phase="running" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('working');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    expect(
      pet.querySelector('[data-pet-motion="working"]')?.getAttribute('data-pet-frame-duration'),
    ).toBe(String(LEGACY_FRAME_DURATION));
    const workingFrames = Array.from(pet.querySelectorAll('[data-pet-frame="true"]'));
    expect(workingFrames).toHaveLength(6);
    expect(
      workingFrames.every((frame) => frame.getAttribute('src')?.includes('xiaoda-pet-working-')),
    ).toBe(true);
    expect(pet.querySelector('[data-pet-poster="true"]')).toBeNull();
    expect(pet.querySelectorAll('[data-pet-active-frame]')).toHaveLength(1);
    const activeFrame = pet.querySelector('[data-pet-active-frame]')?.getAttribute('src');
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION));
    expect(pet.querySelector('[data-pet-active-frame]')?.getAttribute('src')).not.toBe(activeFrame);
    expect(pet.querySelectorAll('[data-pet-active-frame]')).toHaveLength(1);

    fireEvent.click(pet, { clientX: 14, clientY: 58, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    fireEvent.pointerLeave(pet);
    act(() => vi.advanceTimersByTime(700));

    view.rerender(<DesktopPet phase="idle" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION * 7));
    expect(pet.getAttribute('data-desktop-pet')).toBe('sitting');
    expect(pet.querySelector('img')?.getAttribute('src')).toContain('xiaoda-pet-sitting');
  });

  it('连续点击由最新输入立即取代旧动作，不会把旧回应留在队列中', () => {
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

    const secondMotion = pet.querySelector('img');
    expect(pet.getAttribute('data-desktop-pet')).toBe('belly-bounce');
    expect(secondMotion).not.toBe(firstMotion);

    pet.querySelectorAll('[data-pet-frame="true"]').forEach((frame) => fireEvent.load(frame));
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION * 6));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
  });

  it('阶段更新不会打断当前动作，相同动作会从首帧重播而不进入队列', () => {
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
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 3));
    expect(pet.querySelector('[data-pet-frame-index]')?.getAttribute('data-pet-frame-index')).toBe(
      '3',
    );
    fireEvent.click(pet, { clientX: 14, clientY: 58, detail: 1 });
    expect(pet.querySelector('[data-pet-frame-index]')?.getAttribute('data-pet-frame-index')).toBe(
      '0',
    );
    view.rerender(<DesktopPet phase="running" pet={INSTALLED_PET} />);

    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 7));
    expect(pet.querySelector('[data-pet-frame-index]')?.getAttribute('data-pet-frame-index')).toBe(
      '7',
    );
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION));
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

    fireEvent.doubleClick(pet, { clientX: 50, clientY: 66, detail: 2 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('dash');
    act(() => vi.advanceTimersByTime(10_000));
    expect(pet.getAttribute('data-desktop-pet')).toBe('dash');

    pet.querySelectorAll('[data-pet-frame="true"]').forEach((frame) => fireEvent.load(frame));
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION * 5));
    expect(pet.getAttribute('data-desktop-pet')).toBe('dash');
    act(() => vi.advanceTimersByTime(LEGACY_FRAME_DURATION));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
  });

  it('v2 宠物按每行动画的实际帧数播放一次，不会进入透明尾格', () => {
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
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('1');
    expect(sprite().getAttribute('data-pet-frame-count')).toBe('8');
    expect(Number(sprite().getAttribute('data-pet-frame-duration'))).toBeCloseTo(
      DESKTOP_PET_KEY_POSE_FRAME_DURATION,
    );
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 5));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('5');
    expect(sprite().style.backgroundPosition.split(' ')[0]).toBe(`${String((5 / 7) * 100)}%`);

    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 3));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');

    fireEvent.click(pet, { clientX: 50, clientY: 58, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('3');
    expect(Number(sprite().getAttribute('data-pet-frame-duration'))).toBeCloseTo(
      DESKTOP_PET_KEY_POSE_FRAME_DURATION,
    );
    expect(sprite().getAttribute('data-pet-frame-count')).toBe('6');
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');
    fireEvent.click(pet, { clientX: 50, clientY: 3, detail: 1 });
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 3));
    expect(pet.getAttribute('data-desktop-pet')).toBe('belly-bounce');
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('3');
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION));
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('4');
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('4');
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 5));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    expect(sprite().getAttribute('data-pet-sprite-row')).toBe('8');
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');
  });

  it('阶段动作播完后停住，经过稀疏间隔才再次播放一次', () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const view = render(<DesktopPet phase="running" pet={INSTALLED_PET} />);
    const sprite = () =>
      view.getByRole('button').querySelector('[data-pet-frame-index]') as HTMLElement;

    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('1');
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 7));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');

    act(() => vi.advanceTimersByTime(6_999));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('0');
    act(() => vi.advanceTimersByTime(1));
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION));
    expect(sprite().getAttribute('data-pet-frame-index')).toBe('1');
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
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 2));
    expect([row(), frame()]).toEqual(['1', '2']);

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

    fireEvent.click(pet, { clientX: 50, clientY: 58, detail: 1 });
    fireEvent.pointerLeave(pet);
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 2));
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

    expect(sprite?.getAttribute('data-pet-sprite-row')).toBe('1');
    act(() => vi.advanceTimersByTime(DESKTOP_PET_KEY_POSE_FRAME_DURATION * 8));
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
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
  });

  it('拖动期间持续播放方向步态，方向改变立即替换且松手立即收束', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="running" pet={INSTALLED_PET} />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 400,
      top: 120,
      right: 520,
      bottom: 224,
      width: 120,
      height: 104,
      x: 400,
      y: 120,
      toJSON: () => ({}),
    });

    pointer(pet, 'pointerDown', { x: 460, y: 170 });
    pointer(pet, 'pointerMove', { x: 520, y: 170 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-right');
    expect(pet.querySelector('[data-pet-renderer="webgl"]')?.getAttribute('data-pet-loop')).toBe(
      'true',
    );

    act(() => vi.advanceTimersByTime(8_000));
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-right');

    pointer(pet, 'pointerMove', { x: 380, y: 170 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');

    pointer(pet, 'pointerUp', { x: 380, y: 170 });
    expect(pet.getAttribute('data-pet-dragging')).toBeNull();
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
  });

  it('左右轻触在 pointerup 直接播放独立方向动作，合成 click 不重复入队', () => {
    vi.useFakeTimers();
    const view = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 120,
      bottom: 120,
      width: 120,
      height: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    pointer(pet, 'pointerDown', { x: 12, y: 60 });
    pointer(pet, 'pointerUp', { x: 12, y: 60 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');
    expect(pet.querySelector('[data-pet-sprite-row]')?.getAttribute('data-pet-sprite-row')).toBe(
      '2',
    );

    fireEvent.click(pet, { clientX: 12, clientY: 60, detail: 1 });
    act(() => vi.advanceTimersByTime(6_080));
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    pointer(pet, 'pointerDown', { x: 108, y: 60 });
    pointer(pet, 'pointerUp', { x: 108, y: 60 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-right');
    expect(pet.querySelector('[data-pet-sprite-row]')?.getAttribute('data-pet-sprite-row')).toBe(
      '1',
    );
  });

  it('中心触摸在 pointerup 当场确认，不依赖浏览器合成 click', () => {
    const view = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 120,
      bottom: 120,
      width: 120,
      height: 120,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    pointer(pet, 'pointerDown', { x: 60, y: 60 });
    pointer(pet, 'pointerUp', { x: 60, y: 60 });

    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(pet.querySelector('[data-pet-sprite-row]')?.getAttribute('data-pet-sprite-row')).toBe(
      '3',
    );
  });

  it('原生窗口拖动未结束时持续步态，系统拖动结束后恢复任务状态', async () => {
    const completion = deferred();
    const onWindowDrag = vi.fn(() => completion.promise);
    const view = render(
      <DesktopPet phase="running" pet={INSTALLED_PET} standalone onWindowDrag={onWindowDrag} />,
    );
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 400,
      top: 120,
      right: 520,
      bottom: 224,
      width: 120,
      height: 104,
      x: 400,
      y: 120,
      toJSON: () => ({}),
    });

    pointer(pet, 'pointerDown', { x: 460, y: 170 });
    pointer(pet, 'pointerMove', { x: 520, y: 170 });

    expect(onWindowDrag).toHaveBeenCalledOnce();
    expect(pet.getAttribute('data-pet-dragging')).toBe('true');
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-right');

    await act(async () => {
      completion.resolve(true);
      await completion.promise;
    });

    expect(pet.getAttribute('data-pet-dragging')).toBeNull();
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
  });
});

function deferred(): {
  readonly promise: Promise<boolean>;
  readonly resolve: (value: boolean) => void;
} {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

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
  /** DOM 是标准图集降级层；WebGL 画布记录实际优先加载的高清图集。 */
  const loadedSheet = (view: ReturnType<typeof render>) =>
    (view.getByRole('button').querySelector('[data-pet-frame-index]') as HTMLElement).style
      .backgroundImage;

  it('没有补帧条带的启用桌宠使用高清图集', () => {
    const view = render(<DesktopPet phase="idle" pet={HD_PET} />);
    expect(
      view
        .getByRole('button')
        .querySelector('[data-pet-renderer="webgl"]')
        ?.getAttribute('data-pet-source'),
    ).toBe(HD_PET.hdSpritesheet);
    expect(loadedSheet(view)).toContain(INSTALLED_PET.spritesheet);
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
    ['needs-input', 'on'],
    ['error', 'on'],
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
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');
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
  let suite = 0;
  const smoothPet = () => {
    suite += 1;
    const rows = Array.from(
      { length: 9 },
      (_, row) => `/actions/${String(suite)}/row-${String(row)}.webp`,
    );
    return {
      ...INSTALLED_PET,
      origin: 'builtin' as const,
      motion: {
        schemaVersion: 1 as const,
        renderer: 'topos-webgl-v1' as const,
        cellWidth: 192,
        cellHeight: 208,
        pixelRatio: 1,
        actions: rows.map((strip, row) => {
          const keyFrameCount = [6, 8, 8, 4, 5, 8, 6, 6, 6][row] ?? 1;
          return {
            id:
              [
                'idle',
                'run-right',
                'run-left',
                'wave',
                'jump',
                'failed',
                'waiting',
                'working',
                'review',
              ][row] ?? 'idle',
            row,
            strip,
            keyFrameCount,
            textureFrameCount: keyFrameCount * 3,
            loopFrameCount: keyFrameCount * 3,
            onceFrameCount: (keyFrameCount - 1) * 3 + 1,
            fps: 8,
            interpolate: false,
            blockedBlendFrames: [],
          };
        }),
      },
    };
  };
  const spriteOf = (view: ReturnType<typeof render>) =>
    view.getByRole('button').querySelector('[data-pet-frame-index]') as HTMLElement;
  const canvasOf = (view: ReturnType<typeof render>) =>
    view.getByRole('button').querySelector('[data-pet-renderer="webgl"]') as HTMLCanvasElement;

  it('WebGL 只选择当前动作条带，DOM 降级保持常规图集', () => {
    const pet = smoothPet();
    const view = render(<DesktopPet phase="running" pet={pet} />);

    expect(canvasOf(view).getAttribute('data-pet-source')).toBe(pet.motion.actions[1]?.strip);
    expect(canvasOf(view).getAttribute('data-pet-frame-count')).toBe('22');
    expect(canvasOf(view).getAttribute('data-pet-frame-duration')).toBe('500');
    expect(spriteOf(view).style.backgroundImage).toContain(pet.spritesheet);
    expect(spriteOf(view).getAttribute('data-pet-frame-count')).toBe('8');
  });

  it('互动动作使用 3n−2 帧的当前行条带', () => {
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
    fireEvent.click(button, { clientX: 50, clientY: 58, detail: 1 });
    expect(button.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(canvasOf(view).getAttribute('data-pet-source')).toBe(pet.motion.actions[3]?.strip);
    expect(canvasOf(view).getAttribute('data-pet-frame-count')).toBe('10');
    expect(canvasOf(view).getAttribute('data-pet-frame-duration')).toBe('500');
  });

  it('设置页预览不创建 WebGL 上下文，减少动态效果不选择动作条带', () => {
    const pet = smoothPet();
    const preview = render(<DesktopPet phase="running" preview pet={pet} />);
    expect(canvasOf(preview)).toBeNull();
    preview.unmount();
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
    const reduced = render(<DesktopPet phase="running" pet={pet} />);
    expect(canvasOf(reduced).getAttribute('data-pet-source')).toBe(pet.spritesheet);
  });

  it('没有动作条带的用户宠物也接入 WebGL 标准图集路径', () => {
    const view = render(<DesktopPet phase="running" pet={INSTALLED_PET} />);

    expect(canvasOf(view).getAttribute('data-pet-source')).toBe(INSTALLED_PET.spritesheet);
    expect(canvasOf(view).getAttribute('data-pet-frame-count')).toBe('8');
    expect(spriteOf(view).getAttribute('data-pet-frame-count')).toBe('8');
  });
});

import { act, cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Profiler } from 'react';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { DEFAULT_DESKTOP_PET } from '@topos/plugin-desktop-pet/browser';

const INSTALLED_PET = {
  ...DEFAULT_DESKTOP_PET,
  // 默认宠物带视频档案（协议 v3）；这里测的是图集引擎，不能继承它。
  video: undefined,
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

const RECT = {
  left: 400,
  top: 300,
  right: 500,
  bottom: 400,
  width: 100,
  height: 100,
  x: 400,
  y: 300,
  toJSON: () => ({}),
};

beforeEach(() => {
  // 缺省随机数落在「待机」档；需要其它分支的用例各自覆写。
  vi.spyOn(Math, 'random').mockReturnValue(0.1);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(RECT);
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
    ],
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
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

const frontLayer = (pet: HTMLElement) =>
  pet.querySelectorAll('[data-pet-source]')[0] as HTMLElement | undefined;
const visibleLayer = (pet: HTMLElement) =>
  Array.from(pet.querySelectorAll<HTMLElement>('[data-pet-source]')).find(
    (layer) => layer.style.opacity === '1',
  );

describe('输入框上的桌宠', () => {
  it('没有任务时片段始终在播，播完按动作链接下一段', () => {
    vi.mocked(Math.random).mockReturnValueOnce(0.1).mockReturnValue(0.9);
    const pet = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />).getByRole('button');
    expect(pet.dataset.petClip).toBe('idle');
    act(() => vi.advanceTimersByTime(600));
    // 图集第 0 行的真实关键帧，4 FPS 正放再倒放：0.6 秒走到第 2 帧。
    expect(Number(visibleLayer(pet)?.dataset.petFrame)).toBe(2);
    expect(visibleLayer(pet)?.dataset.petSource).toBe(INSTALLED_PET.spritesheet);
    // 待机 6 张关键帧正放再倒放共 11 帧 ≈ 2.75 秒，播完才切到小动作。
    act(() => vi.advanceTimersByTime(1_900));
    expect(pet.dataset.petClip).toBe('idle');
    act(() => vi.advanceTimersByTime(1_000));
    expect(pet.dataset.petClip).not.toBe('idle');
  });

  it('悬停不改变片段', () => {
    const pet = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />).getByRole('button');
    fireEvent.pointerEnter(pet);
    fireEvent.pointerOver(pet);
    act(() => vi.advanceTimersByTime(300));
    expect(pet.dataset.petClip).toBe('idle');
  });

  it('点击：按下不响应，松开后挤压并播放回应片段', () => {
    const pet = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />).getByRole('button');
    const visual = pet.querySelector('[aria-hidden="true"]:has(canvas)') as HTMLElement;
    // 桌宠盒横跨 400–500：点在中间三分之一是回应区。
    pointer(pet, 'pointerDown', { x: 450, y: 350 });
    expect(pet.dataset.petClip).toBe('idle');
    pointer(pet, 'pointerUp', { x: 451, y: 350 });
    expect(pet.dataset.petClip).toBe('wave');
    act(() => vi.advanceTimersByTime(100));
    expect(visual.style.scale).toMatch(/^1 0\./u);
    act(() => vi.advanceTimersByTime(200));
    expect(visual.style.scale).toBe('');
  });

  it('点左右两侧原地往那边跑，桌宠不移动', () => {
    const pet = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />).getByRole('button');
    pointer(pet, 'pointerDown', { x: 410, y: 350 });
    pointer(pet, 'pointerUp', { x: 410, y: 350 });
    expect(pet.dataset.petClip).toBe('run-left');
    pointer(pet, 'pointerDown', { x: 490, y: 350 });
    pointer(pet, 'pointerUp', { x: 490, y: 350 });
    expect(pet.dataset.petClip).toBe('run-right');
    act(() => vi.advanceTimersByTime(1_000));
    expect(pet.style.getPropertyValue('--pet-drag-x')).toMatch(/^0(\.00)?px$|^$/u);
  });

  it('键盘确认等同点击', () => {
    const pet = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />).getByRole('button');
    fireEvent.click(pet, { detail: 0 });
    expect(pet.dataset.petClip).toBe('wave');
  });

  it('拖拽拎起、弹簧跟手，拖动过程不触发 React 提交', () => {
    const commits: string[] = [];
    const pet = render(
      <Profiler id="pet" onRender={(_id, phase) => commits.push(phase)}>
        <DesktopPet phase="idle" pet={INSTALLED_PET} />
      </Profiler>,
    ).getByRole('button');
    pointer(pet, 'pointerDown', { x: 0, y: 0 });
    pointer(pet, 'pointerMove', { x: -40, y: -30 });
    expect(pet.dataset.petClip).toBe('jump');
    const settledCommits = commits.length;
    act(() => vi.advanceTimersByTime(1_000));
    pointer(pet, 'pointerMove', { x: -40, y: -30 });
    act(() => vi.advanceTimersByTime(1_000));
    expect(Number.parseFloat(pet.style.getPropertyValue('--pet-drag-x'))).toBeCloseTo(-40, 0);
    expect(Number.parseFloat(pet.style.getPropertyValue('--pet-drag-y'))).toBeCloseTo(-30, 0);
    expect(commits).toHaveLength(settledCommits);
    pointer(pet, 'pointerUp', { x: -40, y: -30 });
    expect(pet.dataset.petClip).toBe('jump');
  });

  it('任务状态接管动作链，互动后回到最新状态', () => {
    const view = render(<DesktopPet phase="running" pet={INSTALLED_PET} />);
    const pet = view.getByRole('button');
    expect(pet.dataset.petClip).toBe('working');
    expect(pet.dataset.petTaskState).toBe('working');
    view.rerender(<DesktopPet phase="needs-input" pet={INSTALLED_PET} />);
    expect(pet.dataset.petClip).toBe('review');
    view.rerender(<DesktopPet phase="idle" pet={INSTALLED_PET} />);
    expect(pet.dataset.petClip).toBe('idle');
  });

  it('系统减少动态效果时停在首帧，不挤压', () => {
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
    const pet = render(<DesktopPet phase="idle" pet={INSTALLED_PET} />).getByRole('button');
    const visual = pet.querySelector('[aria-hidden="true"]:has(canvas)') as HTMLElement;
    act(() => vi.advanceTimersByTime(5_000));
    expect(pet.dataset.petClip).toBe('idle');
    expect(frontLayer(pet)?.dataset.petFrame ?? visibleLayer(pet)?.dataset.petFrame).toBe('0');
    fireEvent.click(pet, { detail: 0 });
    act(() => vi.advanceTimersByTime(100));
    expect(visual.style.scale).toBe('');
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
    expect(css).not.toContain('@keyframes pet-working-frame');
    expect(css).not.toContain('repeating-conic-gradient');
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?\.particle\s*\{[\s\S]*?animation:\s*none/u,
    );
    expect(css).not.toContain('.image[data-pet-motion=');
    expect(css).not.toContain('.workingSequence[data-pet-motion=');
    expect(css).not.toContain('@keyframes pet-error');
    expect(css).not.toContain('@keyframes pet-head-pat');
    // 悬停与分区点击的旧反馈层已随编排重写撤掉；挤压从脚底锚定。
    expect(css).not.toContain('.reactionFx');
    expect(css).not.toContain('.touchFx');
    expect(css).toMatch(/\.spriteStack\s*\{[^}]*transform-origin:\s*50% 100%/u);
  });

  it('独立桌宠放大时用实际盒尺寸承接缩放，并反向约束光效', () => {
    const view = render(<DesktopPet phase="running" standalone scale={4} />);
    const pet = view.getByRole('button');

    expect(pet.getAttribute('data-pet-standalone')).toBe('true');
    expect(pet.style.width).toBe('768px');
    expect(pet.style.scale).toBe('1');
    expect(Number(pet.style.getPropertyValue('--pet-fx-counter-scale'))).toBeCloseTo(0.25);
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

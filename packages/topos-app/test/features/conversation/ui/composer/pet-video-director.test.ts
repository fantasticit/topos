import { describe, expect, it, vi } from 'vitest';
import type { DesktopPetVideoProfile } from '@topos/plugin-desktop-pet/browser';

import {
  PetVideoDirector,
  type PetVideoPlayerPort,
} from '@/features/conversation/ui/composer/pet-video-director.js';
import type { PetVideoRequest } from '@/features/conversation/ui/composer/pet-video-player.js';
import {
  FakePetClock,
  FakePetStage,
  scriptedRandom,
} from '@/../test/features/conversation/ui/composer/pet-test-doubles.js';

const clip = (id: string) => ({ webm: `${id}.webm`, poster: `${id}.png`, duration: 10 });

function profileWith(
  overrides: Partial<DesktopPetVideoProfile['animations']> = {},
  weights = { idle: 40, turn: 10, move: 10 },
): DesktopPetVideoProfile {
  const ids = [
    'idle',
    'look-around',
    'walk',
    'dragged',
    'click-joy',
    'click-shy',
    'click-tickle',
    'status-working',
    'status-working-2',
    'status-waiting',
    'status-success',
    'status-error',
    'stretch',
    'sign',
  ];
  return {
    schemaVersion: 3,
    renderer: 'topos-video-v3',
    canvas: { width: 640, height: 360, feetY: 330, hitBox: [200, 50, 440, 335] },
    clips: Object.fromEntries(ids.map((id) => [id, clip(id)])),
    animations: {
      idle: ['idle'],
      turn: ['look-around'],
      drag: ['dragged'],
      clicks: ['click-joy', 'click-shy'],
      touch: { head: ['click-shy'], feet: ['click-tickle'] },
      moves: [{ clip: 'walk', leadSec: 1.5, tailSec: 2, minDist: 120, maxDist: 320 }],
      categories: [
        { id: 'small', weight: 30, actions: ['stretch'] },
        { id: 'text', weight: 10, actions: ['sign'], noMirror: true },
      ],
      workStatus: {
        working: ['status-working'],
        waiting: ['status-waiting'],
        success: ['status-success'],
        error: ['status-error'],
      },
      ...overrides,
    },
    weights,
  };
}

class FakeVideoPlayer implements PetVideoPlayerPort {
  readonly requests: PetVideoRequest[] = [];

  get clip(): string | null {
    return this.last?.clip ?? null;
  }

  get last(): PetVideoRequest | undefined {
    return this.requests[this.requests.length - 1];
  }

  get clips(): string[] {
    return this.requests.map((request) => request.clip);
  }

  play(request: PetVideoRequest): void {
    this.requests.push(request);
  }

  finish(): void {
    this.last?.onEnded?.();
  }
}

const BOUNDS = { minX: 0, maxX: 1000, minY: -400, maxY: 0 };

function setup(
  options: {
    random?: readonly number[];
    profile?: DesktopPetVideoProfile;
    reducedMotion?: boolean;
    inPlace?: boolean;
    x?: number;
    onDoubleTap?: () => void;
  } = {},
) {
  const clock = new FakePetClock();
  const player = new FakeVideoPlayer();
  const stage = new FakePetStage({ x: options.x ?? 500, y: 0 }, BOUNDS);
  if (options.inPlace === true) {
    Object.defineProperty(stage, 'physics', { value: false });
  }
  const onSquash = vi.fn();
  const director = new PetVideoDirector({
    profile: options.profile ?? profileWith(),
    player,
    stage,
    clock,
    random: scriptedRandom(options.random ?? [0.1]),
    reducedMotion: options.reducedMotion ?? false,
    width: () => 231,
    onSquash,
    onDoubleTap: options.onDoubleTap,
  });
  return { clock, player, stage, onSquash, director };
}

describe('视频动作链', () => {
  it('片段播完才按权重抽下一段', () => {
    // 每一步先抽类别再抽片段。权重总和 100：0.1 → 待机；0.65 → 小动作分类
    const { player, director } = setup({ random: [0.1, 0, 0.65, 0] });
    director.start('idle');
    expect(player.clips).toEqual(['idle']);
    expect(player.last?.loop).toBe(false);
    player.finish();
    expect(player.clips).toEqual(['idle', 'stretch']);
  });

  it('播完接下一段是自然衔接（淡入），点击打断是硬切', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('idle');
    expect(player.last?.crossfade).toBe(false);
    player.finish();
    expect(player.last?.crossfade).toBe(true);
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.5 });
    expect(player.last?.crossfade).toBe(false);
  });

  it('转身播完翻转朝向，之后的片段整体镜像；不能镜像的分类朝右时跳过', () => {
    const { player, director } = setup({ random: [0.45, 0, 0.1, 0, 0.99, 0] });
    director.start('idle');
    expect(player.last).toMatchObject({ clip: 'look-around', mirror: false });
    player.finish();
    expect(player.last).toMatchObject({ clip: 'idle', mirror: true });
    player.finish();
    // 朝右时 0.99 本会落到「文字」分类，被跳过后落在小动作分类
    expect(player.last).toMatchObject({ clip: 'stretch', mirror: true });
  });

  it('输入框旁行走按播放时间平移，首尾静止段原地，走完落定再接下一段', () => {
    const { clock, player, stage, director } = setup({ random: [0.55, 0, 0.1] });
    director.start('idle');
    expect(player.last?.clip).toBe('walk');
    const video = { currentTime: 0, duration: 10 } as HTMLVideoElement;
    player.last?.onReady?.(video);
    clock.advance(16);
    expect(stage.point.x).toBe(500);
    video.currentTime = 1.5 + 3.25;
    clock.advance(16);
    expect(stage.point.x).toBeCloseTo(500 - 30, 0);
    video.currentTime = 9;
    clock.advance(16);
    expect(stage.point.x).toBeCloseTo(440, 0);
    player.finish();
    expect(stage.settled).toBe(1);
    expect(player.last?.clip).toBe('idle');
  });

  it('靠边掉头的行走硬切：反向镜像的站姿不和上一段叠在一起淡入', () => {
    // 从播完回调里接行走（自然衔接），但朝左已放不下，只能掉头向右。
    const { player, director } = setup({ random: [0.1, 0, 0.55, 0.5], x: 20 });
    director.start('idle');
    player.finish();
    expect(player.last).toMatchObject({ clip: 'walk', mirror: true, crossfade: false });
  });

  it('行走中被点击打断：把走到的位置落定', () => {
    const { clock, player, stage, director } = setup({ random: [0.55, 0, 0.1] });
    director.start('idle');
    const video = { currentTime: 4, duration: 10 } as HTMLVideoElement;
    player.last?.onReady?.(video);
    clock.advance(16);
    expect(stage.settled).toBe(0);
    director.pointerDown({ x: 0, y: 0 });
    expect(stage.settled).toBe(1);
  });

  it('独立窗口原地行走，不移动窗口', () => {
    const { clock, player, stage, director } = setup({ random: [0.55, 0, 0.1], inPlace: true });
    director.start('idle');
    expect(player.last?.clip).toBe('walk');
    expect(player.last?.onReady).toBeUndefined();
    clock.advance(1000);
    expect(stage.moves).toEqual([]);
  });
});

describe('点击、触摸与拖拽', () => {
  it('点身体挤压并随机回应，点头与腿脚用触摸片段，点两侧行走', () => {
    const { player, onSquash, director } = setup({ random: [0.1] });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.5 });
    expect(['click-joy', 'click-shy']).toContain(player.last?.clip);
    // 挤压等回应片段真正成为前台才发生（参考 pendingSquash），不和切换叠在一起。
    expect(onSquash).not.toHaveBeenCalled();
    player.last?.onReady?.({} as HTMLVideoElement);
    expect(onSquash).toHaveBeenCalledWith(0.55);
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.1 });
    expect(player.last?.clip).toBe('click-shy');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.9 });
    expect(player.last?.clip).toBe('click-tickle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.9, y: 0.5 });
    expect(player.last).toMatchObject({ clip: 'walk', mirror: true });
  });

  it('没有拖拽片段时，甩出飞行途中旧片段播完也不会接管舞台', () => {
    const { clock, player, stage, director } = setup({
      random: [0.1],
      profile: profileWith({ drag: [] }),
      x: 200,
    });
    director.start('idle');
    const stale = player.last;
    director.pointerDown({ x: 0, y: 0 });
    for (let step = 1; step <= 10; step += 1) {
      clock.advance(10, 10);
      director.pointerMove({ x: step * 25, y: -step * 10 });
    }
    director.pointerUp();
    const played = player.requests.length;
    stale?.onEnded?.();
    expect(player.requests).toHaveLength(played);
    clock.advance(15_000);
    expect(stage.point.y).toBe(0);
    expect(player.last?.clip).toBe('idle');
    // 落定后迟到的旧回调同样作废，不会让动作链多走一步。
    const settled = player.requests.length;
    stale?.onEnded?.();
    expect(player.requests).toHaveLength(settled);
  });

  it('行走片段就绪前被按住：迟到的就绪回调不再启动平移，舞台只听手势', () => {
    const { clock, player, stage, director } = setup({ random: [0.55, 0, 0.1] });
    director.start('idle');
    const walk = player.last;
    director.pointerDown({ x: 0, y: 0 });
    walk?.onReady?.({ currentTime: 5, duration: 10 } as HTMLVideoElement);
    clock.advance(100);
    expect(stage.moves).toEqual([]);
  });

  it('配了双击：第二下开关菜单并回到动作链，不再播第二个回应', () => {
    const onDoubleTap = vi.fn();
    const { clock, player, director } = setup({ random: [0.1], onDoubleTap });
    director.start('idle');
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp({ x: 0.5, y: 0.5 });
    const reactions = player.clips.filter((one) => one.startsWith('click-')).length;
    clock.advance(200);
    director.pointerDown({ x: 12, y: 11 });
    director.pointerUp({ x: 0.5, y: 0.5 });
    expect(onDoubleTap).toHaveBeenCalledOnce();
    expect(player.clips.filter((one) => one.startsWith('click-'))).toHaveLength(reactions);
    expect(player.last?.clip).toBe('idle');
    // 回到动作链后照常衔接：播完再抽下一段（随机数 0.1 落在待机档）
    const before = player.requests.length;
    player.finish();
    expect(player.requests).toHaveLength(before + 1);
    expect(player.last).toMatchObject({ clip: 'idle', crossfade: true });
  });

  it('双击的两下离得远就是两次点击', () => {
    const onDoubleTap = vi.fn();
    const { clock, director } = setup({ random: [0.1], onDoubleTap });
    director.start('idle');
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp({ x: 0.5, y: 0.5 });
    clock.advance(200);
    director.pointerDown({ x: 80, y: 10 });
    director.pointerUp({ x: 0.5, y: 0.5 });
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('拖拽播拎起片段，落定后回动作链', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerMove({ x: 30, y: -30 });
    expect(player.last?.clip).toBe('dragged');
    director.pointerUp();
    expect(player.last?.clip).toBe('idle');
  });
});

describe('任务状态', () => {
  it('运行中循环播放单个工作片段，结束时庆祝一次后回动作链', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('running');
    expect(player.last).toMatchObject({ clip: 'status-working', loop: true });
    director.setPhase('idle');
    expect(player.last).toMatchObject({ clip: 'status-success', loop: false });
    player.finish();
    expect(player.last?.clip).toBe('idle');
  });

  it('同一档有多个候选时播完一段轮换下一段', () => {
    const profile = profileWith({
      workStatus: { working: ['status-working', 'status-working-2'] },
    });
    const { player, director } = setup({ random: [0], profile });
    director.start('running');
    expect(player.last).toMatchObject({ clip: 'status-working', loop: false });
    player.finish();
    expect(player.last?.clip).toBe('status-working-2');
  });

  it('出错只播一次，互动之后回到动作链而不是重播', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('idle');
    director.setPhase('error');
    expect(player.last).toMatchObject({ clip: 'status-error', loop: false });
    player.finish();
    expect(player.last?.clip).toBe('idle');
    director.activate();
    player.finish();
    expect(player.last?.clip).toBe('idle');
  });

  it('互动结束后回到当时最新的状态', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('running');
    director.activate();
    director.setPhase('needs-input');
    player.finish();
    expect(player.last).toMatchObject({ clip: 'status-waiting', loop: true });
  });
});

describe('减少动态效果', () => {
  it('停在待机首帧；点击后计时收尾，仍能切到任务状态；不行走、不挤压', () => {
    const { clock, player, onSquash, director } = setup({
      random: [0.55],
      reducedMotion: true,
    });
    director.start('idle');
    expect(player.clips).toEqual(['idle']);
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.9, y: 0.5 });
    expect(player.last?.clip).not.toBe('walk');
    expect(onSquash).not.toHaveBeenCalled();
    clock.advance(1_300);
    director.setPhase('running');
    expect(player.last?.clip).toBe('status-working');
  });
});

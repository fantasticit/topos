import { describe, expect, it, vi } from 'vitest';
import type { PetClipId } from '@topos/plugin-desktop-pet/browser';

import {
  PetClipPlayer,
  type PetClipRequest,
} from '@/features/conversation/ui/composer/pet-clip-player.js';
import {
  PET_HOP_MS,
  PetDirector,
  type PetPlayerPort,
} from '@/features/conversation/ui/composer/pet-director.js';
import { DEFAULT_DESKTOP_PET } from '@/features/preferences/model/index.js';
import {
  FakePetClock,
  FakePetStage,
  FakePetSurface,
  scriptedRandom,
} from '@/../test/features/conversation/ui/composer/pet-test-doubles.js';

class FakePlayer implements PetPlayerPort {
  readonly requests: PetClipRequest[] = [];
  held = false;
  released = 0;

  get clip(): PetClipId | null {
    return this.requests[this.requests.length - 1]?.clip ?? null;
  }

  get clips(): PetClipId[] {
    return this.requests.map((request) => request.clip);
  }

  get last(): PetClipRequest | undefined {
    return this.requests[this.requests.length - 1];
  }

  play(request: PetClipRequest): void {
    this.requests.push(request);
    this.held = request.holdAt !== undefined;
  }

  preload(): void {}

  release(): void {
    this.released += 1;
    this.held = false;
  }

  /** 让当前片段「播完」。 */
  finish(): void {
    this.last?.onEnded?.();
  }
}

const BOUNDS = { minX: 0, maxX: 1000, minY: -400, maxY: 0 };

function setup(
  options: {
    random?: readonly number[];
    reducedMotion?: boolean;
    x?: number;
    y?: number;
    atlas?: boolean;
    fakeJump?: boolean;
    drop?: Partial<Record<PetClipId, number[]>>;
    onDoubleTap?: () => void;
  } = {},
) {
  const clock = new FakePetClock();
  const player = new FakePlayer();
  const stage = new FakePetStage({ x: options.x ?? 500, y: options.y ?? 0 }, BOUNDS);
  const onSquash = vi.fn();
  const onInputBusy = vi.fn();
  const onHop = vi.fn();
  const director = new PetDirector({
    motion: DEFAULT_DESKTOP_PET.motion,
    player,
    stage,
    clock,
    random: scriptedRandom(options.random ?? [0.1]),
    reducedMotion: options.reducedMotion ?? false,
    atlas: options.atlas === false ? undefined : { url: 'atlas', columns: 8, rows: 11 },
    onSquash,
    onInputBusy,
    onHop,
    onDoubleTap: options.onDoubleTap,
    fixes:
      options.fakeJump === undefined && options.drop === undefined
        ? undefined
        : { fakeJump: options.fakeJump ?? false, drop: options.drop ?? {} },
  });
  return { clock, player, stage, onSquash, onInputBusy, onHop, director };
}

describe('自主动作链', () => {
  it('片段播完才抽下一段，首尾相接不停顿', () => {
    // 依次：待机、小动作（挥手）、待机
    const { player, director } = setup({ random: [0.1, 0.9, 0.1, 0.1] });
    director.start('idle');
    expect(player.clips).toEqual(['idle']);
    player.finish();
    expect(player.clips).toEqual(['idle', 'wave']);
    player.finish();
    expect(player.clips).toEqual(['idle', 'wave', 'idle']);
  });

  it('跑步是原地动画：取图集真实关键帧，播完整数个步态周期后回待机，桌宠不移动', () => {
    // 漫游档 → 朝右、3 个周期
    const { clock, player, stage, director } = setup({ random: [0.6, 0.2, 0.1] });
    director.start('idle');
    expect(player.last).toMatchObject({ clip: 'run-right', loop: true });
    expect(player.last?.source).toMatchObject({ url: 'atlas', offset: 8, frameCount: 8, fps: 10 });
    expect(player.last?.source.sequence).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    clock.advance(2300);
    expect(player.last?.clip).toBe('run-right');
    clock.advance(200);
    expect(player.last?.clip).toBe('idle');
    expect(stage.moves).toEqual([]);
  });

  it('没有图集时退回该动作自己的平滑条带', () => {
    const { player, director } = setup({ random: [0.6, 0], atlas: false });
    director.start('idle');
    expect(player.last?.clip).toBe('run-left');
    expect(player.last?.source.url).toBe(DEFAULT_DESKTOP_PET.motion.actions[2]?.strip);
    expect(player.last?.source.offset).toBeUndefined();
  });
});

describe('任务状态', () => {
  it('运行中循环工作片段，结束时挥手收尾后回动作链', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('running');
    expect(player.last).toMatchObject({ clip: 'working', loop: true });
    director.setPhase('idle');
    expect(player.last?.clip).toBe('wave');
    player.finish();
    expect(player.last?.clip).toBe('idle');
  });

  it('出错只播一次，互动之后不再重播', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('idle');
    director.setPhase('error');
    expect(player.last).toMatchObject({ clip: 'failed', loop: false });
    player.finish();
    expect(player.last?.clip).toBe('idle');
    director.activate();
    player.finish();
    expect(player.last?.clip).toBe('idle');
  });

  it('互动结束后回到当时最新的状态片段', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('running');
    director.activate();
    director.setPhase('needs-input');
    expect(player.last?.clip).toBe('wave');
    player.finish();
    expect(player.last).toMatchObject({ clip: 'review', loop: true });
  });
});

describe('点击与拖拽', () => {
  it('按下不改片段；未过阈值松开是点击：挤压并轮换回应', () => {
    const { player, onSquash, onInputBusy, director } = setup({ random: [0.1] });
    director.start('idle');
    director.pointerDown({ x: 10, y: 10 });
    expect(player.clips).toEqual(['idle']);
    expect(onInputBusy).toHaveBeenLastCalledWith(true);
    director.pointerMove({ x: 13, y: 12 });
    director.pointerUp();
    expect(onInputBusy).toHaveBeenLastCalledWith(false);
    expect(onSquash).toHaveBeenCalledWith(0.55);
    expect(player.last?.clip).toBe('wave');
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp();
    expect(player.last?.clip).toBe('jump');
  });

  it('配了双击：时限内、离得近的第二下开关菜单而不再回应；超时或第三下仍是点击', () => {
    const onDoubleTap = vi.fn();
    const { clock, player, director } = setup({ random: [0.1], onDoubleTap });
    director.start('idle');
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp();
    expect(player.last?.clip).toBe('wave');
    clock.advance(200);
    director.pointerDown({ x: 14, y: 12 });
    director.pointerUp();
    expect(onDoubleTap).toHaveBeenCalledOnce();
    expect(player.clips).not.toContain('jump');
    // 紧接着的第三下不和第二下凑成双击，是一次普通点击
    clock.advance(200);
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp();
    expect(onDoubleTap).toHaveBeenCalledOnce();
    expect(player.last?.clip).toBe('jump');
    // 间隔超过时限：两次普通点击
    clock.advance(2_000);
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp();
    clock.advance(600);
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp();
    expect(onDoubleTap).toHaveBeenCalledOnce();
  });

  it('第一下点在一侧开跑、第二下凑成双击：跑步停下，回到动作链', () => {
    const onDoubleTap = vi.fn();
    const { clock, player, director } = setup({ random: [0.1], onDoubleTap });
    director.start('idle');
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp({ x: 0.9, y: 0.5 });
    expect(player.last?.clip).toBe('run-right');
    clock.advance(150);
    director.pointerDown({ x: 10, y: 10 });
    director.pointerUp({ x: 0.9, y: 0.5 });
    expect(onDoubleTap).toHaveBeenCalledOnce();
    expect(player.last?.clip).toBe('idle');
  });

  it('点左右三分之一原地往那边跑，跑完回到当时的状态；中间随机抽回应', () => {
    const { clock, player, stage, onSquash, director } = setup({ random: [0.1] });
    director.start('running');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.1, y: 0.5 });
    expect(player.last).toMatchObject({ clip: 'run-left', loop: true });
    expect(onSquash).not.toHaveBeenCalled();
    clock.advance(3000);
    expect(player.last).toMatchObject({ clip: 'working', loop: true });
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.9, y: 0.5 });
    expect(player.last?.clip).toBe('run-right');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.5 });
    expect(['wave', 'jump', 'review']).toContain(player.last?.clip);
    expect(stage.moves).toEqual([]);
  });

  it('点头与点腿脚各有固定回应', () => {
    const { player, director } = setup({ random: [0.1] });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.1 });
    expect(player.last?.clip).toBe('waiting');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.9 });
    expect(player.last?.clip).toBe('jump');
  });

  it('抚摸不同部位触发不同动作；路过不算，互动片段播放中不打断', () => {
    const { clock, player, director } = setup({ random: [0.1] });
    director.start('idle');
    const strokeAt = (ratio: { x: number; y: number }) => {
      for (let step = 0; step <= 6; step += 1) {
        clock.advance(16);
        director.stroke({ x: step * 20, y: 0 }, ratio);
      }
    };
    // 只划了 40px：路过，不回应
    director.stroke({ x: 0, y: 0 }, { x: 0.5, y: 0.1 });
    director.stroke({ x: 40, y: 0 }, { x: 0.5, y: 0.1 });
    expect(player.last?.clip).toBe('idle');

    strokeAt({ x: 0.5, y: 0.1 });
    expect(player.last?.clip).toBe('waiting');
    // 回应播放中再摸身体不打断
    strokeAt({ x: 0.5, y: 0.5 });
    expect(player.last?.clip).toBe('waiting');
    player.finish();
    strokeAt({ x: 0.5, y: 0.5 });
    expect(player.last?.clip).toBe('wave');
    player.finish();
    strokeAt({ x: 0.5, y: 0.9 });
    expect(player.last?.clip).toBe('jump');
  });

  it('输入框旁的拖拽与轻放夹在可活动范围内，拖到输入区下方或视口外也找得回来', () => {
    const { clock, stage, director } = setup({ random: [0.1] });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerMove({ x: 900, y: 600 });
    clock.advance(1_000);
    director.pointerMove({ x: 900, y: 600 });
    clock.advance(1_000);
    expect(stage.point.x).toBeLessThanOrEqual(1000);
    expect(stage.point.y).toBeLessThanOrEqual(0);
    clock.advance(300);
    director.pointerUp();
    expect(stage.point.x).toBeLessThanOrEqual(1000);
    expect(stage.point.y).toBe(0);
  });

  it('按住时被销毁也交还输入占用并停止读取光标', () => {
    const { stage, onInputBusy, director } = setup({ random: [0.1] });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    expect(stage.tracking).toBe(true);
    director.dispose();
    expect(stage.tracking).toBe(false);
    expect(onInputBusy).toHaveBeenLastCalledWith(false);
  });

  it('舞台关闭物理时拖拽 1:1 跟手，松手原地放下不甩出', () => {
    const { clock, stage, onSquash, director } = setup({ random: [0.1] });
    Object.defineProperty(stage, 'physics', { value: false });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    for (let step = 1; step <= 10; step += 1) {
      clock.advance(10, 10);
      director.pointerMove({ x: step * 25, y: -step * 10 });
    }
    expect(stage.point).toEqual({ x: 750, y: -100 });
    director.pointerUp();
    const released = stage.moves.length;
    clock.advance(3000);
    expect(stage.moves).toHaveLength(released);
    expect(onSquash).toHaveBeenCalledWith(0.88);
  });

  it('按住期间片段播完不推进动作链，松开后才回应', () => {
    const { player, director } = setup({ random: [0.1, 0.9, 0.1] });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    player.finish();
    expect(player.clips).toEqual(['idle']);
    director.pointerUp();
    expect(player.clips).toHaveLength(2);
    expect(['wave', 'jump', 'review']).toContain(player.last?.clip);
  });

  it('拖拽停在拎起帧并以弹簧追指针，轻放后播完落地再回动作链', () => {
    const { clock, player, stage, director } = setup({ random: [0.1] });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerMove({ x: 20, y: -20 });
    expect(player.last?.clip).toBe('jump');
    expect(player.last?.holdAt).toBeGreaterThan(0);
    clock.advance(1000);
    director.pointerMove({ x: 20, y: -20 });
    clock.advance(1000);
    expect(stage.point.x).toBeCloseTo(520, 0);
    expect(stage.point.y).toBeCloseTo(-20, 0);
    director.pointerUp();
    expect(player.released).toBe(1);
    expect(stage.settled).toBe(1);
    player.finish();
    expect(player.last?.clip).toBe('idle');
  });

  it('舞台量得到原生光标时以它为准，窗口移动不会让指针位置来回跳', () => {
    const { clock, stage, director } = setup({ random: [0.1] });
    director.start('idle');
    // 视口坐标被窗口移动污染：原生光标在 (1000, 800) 附近平稳移动。
    director.pointerDown({ x: 50, y: 50 });
    stage.live = { x: 1000, y: 800 };
    director.pointerMove({ x: 50, y: 50 });
    stage.live = { x: 1040, y: 770 };
    director.pointerMove({ x: 9999, y: -9999 });
    clock.advance(1000);
    director.pointerMove({ x: -9999, y: 9999 });
    clock.advance(1000);
    expect(stage.point.x).toBeCloseTo(540, 0);
    expect(stage.point.y).toBeCloseTo(-30, 0);
    director.pointerUp();
    expect(stage.tracking).toBe(false);
  });

  it('快甩按抛物线飞行、撞边反弹，每次落地挤压，最终落定', () => {
    const { clock, stage, onSquash, director } = setup({ random: [0.1], y: -200 });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    for (let step = 1; step <= 10; step += 1) {
      clock.advance(10, 10);
      director.pointerMove({ x: step * 25, y: -step * 10 });
    }
    director.pointerUp();
    const released = stage.moves.length;
    clock.advance(15_000);
    const flight = stage.moves.slice(released);
    // 先向右上飞：抛出方向与甩动方向一致
    expect((flight[5]?.x ?? 0) - (flight[0]?.x ?? 0)).toBeGreaterThan(0);
    expect((flight[5]?.y ?? 0) - (flight[0]?.y ?? 0)).toBeLessThan(0);
    // 始终在可活动范围内，最终停在地面
    expect(flight.every((point) => point.x >= 0 && point.x <= 1000 && point.y >= -400)).toBe(true);
    expect(stage.point.y).toBe(0);
    expect(stage.settled).toBeGreaterThanOrEqual(1);
    expect(onSquash).toHaveBeenCalled();
    expect(onSquash.mock.calls.every(([depth]) => depth >= 0.55 && depth <= 0.8)).toBe(true);
  });

  it('空中接住不会从下蹲帧重播拎起片段', () => {
    const { clock, player, director } = setup({ random: [0.1], y: -300 });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    for (let step = 1; step <= 10; step += 1) {
      clock.advance(10, 10);
      director.pointerMove({ x: step * 25, y: 0 });
    }
    director.pointerUp();
    clock.advance(100);
    const plays = player.requests.length;
    director.pointerDown({ x: 0, y: 0 });
    director.pointerMove({ x: 30, y: 0 });
    expect(player.requests.length).toBe(plays);
  });
});

describe('坏帧修正', () => {
  it('剔除镜头推近的坏帧，剩下的帧照常正放再倒放', () => {
    const { player, director } = setup({ random: [0.1], drop: { failed: [2, 3, 4, 5] } });
    director.start('error');
    expect(player.last?.clip).toBe('failed');
    expect(player.last?.source.sequence).toEqual([0, 1, 6, 7, 6, 1, 0]);
  });

  it('假跳的宠物点腿脚改为程序化跳跃，不播被放大的跳跃帧', () => {
    const { clock, player, onHop, onSquash, director } = setup({ random: [0.1], fakeJump: true });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.9 });
    expect(onHop).toHaveBeenCalledOnce();
    expect(onSquash).not.toHaveBeenCalled();
    expect(player.clips).not.toContain('jump');
    clock.advance(600);
    expect(player.last?.clip).toBe('idle');
  });

  it('程序化跳跃按 PET_HOP_MS 收尾：不早于、也不晚于这个时长', () => {
    const { clock, player, director } = setup({ random: [0.1], fakeJump: true });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerUp({ x: 0.5, y: 0.9 });
    const before = player.requests.length;
    clock.advance(PET_HOP_MS - 16);
    expect(player.requests).toHaveLength(before);
    clock.advance(32);
    expect(player.requests.length).toBeGreaterThan(before);
  });

  it('假跳的宠物拖拽拎起时停在待机姿势，松手接着播完', () => {
    const { player, director } = setup({ random: [0.1], fakeJump: true });
    director.start('idle');
    director.pointerDown({ x: 0, y: 0 });
    director.pointerMove({ x: 30, y: -30 });
    expect(player.last).toMatchObject({ clip: 'idle', holdAt: 0 });
    director.pointerUp();
    expect(player.released).toBe(1);
  });
});

describe('减少动态效果', () => {
  it('用真实播放器：点击或任务收尾之后仍然回到最新的任务状态，不会卡在回应里', () => {
    const clock = new FakePetClock();
    const surface = new FakePetSurface();
    surface.ready.add('atlas');
    const player = new PetClipPlayer(surface, clock, true);
    const played: string[] = [];
    const director = new PetDirector({
      motion: DEFAULT_DESKTOP_PET.motion,
      player: {
        get clip() {
          return player.clip;
        },
        get held() {
          return player.held;
        },
        play: (request) => {
          played.push(request.clip);
          player.play(request);
        },
        preload: () => undefined,
        release: () => player.release(),
      },
      stage: new FakePetStage({ x: 0, y: 0 }, BOUNDS),
      clock,
      random: () => 0.1,
      reducedMotion: true,
      atlas: { url: 'atlas', columns: 8, rows: 11 },
      onSquash: () => undefined,
    });
    director.start('running');
    director.setPhase('idle');
    expect(played.at(-1)).toBe('wave');
    director.activate();
    clock.advance(2_000);
    director.setPhase('running');
    expect(played.at(-1)).toBe('working');
  });

  it('只停在待机首帧，不漫游、不挤压、不抛掷', () => {
    const { clock, player, stage, onSquash, director } = setup({
      random: [0.6, 0.2],
      reducedMotion: true,
    });
    director.start('idle');
    expect(player.clips).toEqual(['idle']);
    director.pointerDown({ x: 0, y: 0 });
    director.pointerMove({ x: 40, y: -30 });
    expect(stage.point).toEqual({ x: 540, y: -30 });
    director.pointerUp();
    clock.advance(2000);
    expect(stage.point).toEqual({ x: 540, y: -30 });
    director.activate();
    expect(onSquash).not.toHaveBeenCalled();
  });
});

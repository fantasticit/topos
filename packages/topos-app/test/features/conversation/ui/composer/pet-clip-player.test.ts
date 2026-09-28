import { describe, expect, it, vi } from 'vitest';

import { PetClipPlayer } from '@/features/conversation/ui/composer/pet-clip-player.js';
import { PetClipTimeline } from '@/features/conversation/ui/composer/pet-clip-timeline.js';
import {
  FakePetClock,
  FakePetSurface,
  fakeSource,
} from '@/../test/features/conversation/ui/composer/pet-test-doubles.js';

const FRAME = 1000 / 24;

describe('片段时间轴', () => {
  it('一次片段播到末帧后才算结束', () => {
    const timeline = new PetClipTimeline({ frameCount: 3, frameDuration: 10, loop: false }, 0);
    expect(timeline.sample(0)).toEqual({ frame: 0, ended: false });
    expect(timeline.sample(25)).toEqual({ frame: 2, ended: false });
    expect(timeline.sample(30)).toEqual({ frame: 2, ended: true });
  });

  it('单帧片段也要占一个帧时长才结束，不会在播放的同一刻同步播完', () => {
    const timeline = new PetClipTimeline({ frameCount: 1, frameDuration: 100, loop: false }, 0);
    expect(timeline.sample(0).ended).toBe(false);
    expect(timeline.sample(100).ended).toBe(true);
  });

  it('循环片段回到首帧且永不结束', () => {
    const timeline = new PetClipTimeline({ frameCount: 3, frameDuration: 10, loop: true }, 0);
    expect(timeline.sample(35)).toEqual({ frame: 0, ended: false });
  });

  it('保持帧停住，松开后从那一帧接着播完', () => {
    const timeline = new PetClipTimeline(
      { frameCount: 10, frameDuration: 10, loop: false, holdAt: 4 },
      0,
    );
    expect(timeline.sample(500)).toEqual({ frame: 4, ended: false });
    timeline.release(500);
    expect(timeline.held).toBe(false);
    expect(timeline.sample(520).frame).toBe(6);
    expect(timeline.sample(560).ended).toBe(true);
  });
});

function setup(reducedMotion = false) {
  const clock = new FakePetClock();
  const surface = new FakePetSurface();
  surface.ready.add('idle');
  const player = new PetClipPlayer(surface, clock, reducedMotion);
  return { clock, surface, player };
}

describe('片段播放器', () => {
  it('播完只通知一次，并停在末帧', () => {
    const { clock, surface, player } = setup();
    const onEnded = vi.fn();
    player.play({
      clip: 'idle',
      source: fakeSource('idle', 12),
      loop: false,
      onEnded,
    });
    clock.advance(FRAME * 12 + 100);
    expect(onEnded).toHaveBeenCalledTimes(1);
    // 播完后再被唤醒一次帧循环（例如松开保持），也不能重复通知。
    player.release();
    clock.advance(100);
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(surface.last).toEqual([expect.objectContaining({ url: 'idle', frame: 11, alpha: 1 })]);
    expect(clock.pendingFrames).toBe(0);
  });

  it('新片段就绪前旧片段继续播，就绪后一次性切换且旧回调作废', async () => {
    const { clock, surface, player } = setup();
    const oldEnded = vi.fn();
    player.play({
      clip: 'idle',
      source: fakeSource('idle', 12),
      loop: false,
      onEnded: oldEnded,
    });
    player.play({
      clip: 'wave',
      source: fakeSource('wave'),
      loop: false,
    });
    clock.advance(FRAME * 3);
    expect(surface.last.map((layer) => layer.url)).toEqual(['idle']);
    expect(surface.last[0]?.frame).toBeGreaterThan(0);
    surface.waiting.get('wave')?.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(player.clip).toBe('wave');
    expect(surface.last.map((layer) => layer.url)).toEqual(['wave']);
    clock.advance(FRAME * 20);
    expect(oldEnded).not.toHaveBeenCalled();
  });

  it('片段之间硬切：任何时刻只画一个角色', () => {
    const { clock, surface, player } = setup();
    surface.ready.add('wave');
    player.play({ clip: 'idle', source: fakeSource('idle'), loop: true });
    clock.advance(100);
    player.play({ clip: 'wave', source: fakeSource('wave'), loop: false });
    clock.advance(200);
    expect(surface.draws.every((layers) => layers.length === 1)).toBe(true);
    expect(surface.last.map((layer) => layer.url)).toEqual(['wave']);
  });

  it('按帧序列与偏移取帧：正放再倒放回到首帧结束', () => {
    const { clock, surface, player } = setup();
    surface.ready.add('atlas');
    const onEnded = vi.fn();
    player.play({
      clip: 'wave',
      source: {
        url: 'atlas',
        columns: 8,
        rows: 11,
        offset: 24,
        sequence: [0, 1, 2, 1, 0],
        frameCount: 3,
        fps: 10,
      },
      loop: false,
      onEnded,
    });
    const seen: number[] = [];
    for (let step = 0; step < 6; step += 1) {
      seen.push(surface.last[0]?.frame ?? -1);
      clock.advance(100, 100);
    }
    expect(seen).toEqual([24, 25, 26, 25, 24, 24]);
    expect(onEnded).toHaveBeenCalledOnce();
  });

  it('加载失败时延迟交还给编排器', async () => {
    const { clock, surface, player } = setup();
    const onEnded = vi.fn();
    player.play({
      clip: 'jump',
      source: fakeSource('jump'),
      loop: false,
      onEnded,
    });
    surface.waiting.get('jump')?.reject(new Error('404'));
    await Promise.resolve();
    await Promise.resolve();
    clock.advance(500);
    expect(onEnded).not.toHaveBeenCalled();
    clock.advance(600);
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it('减少动态效果时停在首帧且不通知结束', () => {
    const { clock, surface, player } = setup(true);
    const onEnded = vi.fn();
    player.play({
      clip: 'idle',
      source: fakeSource('idle'),
      loop: false,
      onEnded,
    });
    clock.advance(2000);
    expect(surface.last).toEqual([expect.objectContaining({ frame: 0, alpha: 1 })]);
    expect(onEnded).not.toHaveBeenCalled();
  });
});

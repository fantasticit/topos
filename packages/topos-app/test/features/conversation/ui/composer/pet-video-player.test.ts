import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopPetVideoProfile } from '@topos/plugin-desktop-pet/browser';

import {
  petVideoSourceOf,
  PetVideoPlayer,
} from '@/features/conversation/ui/composer/pet-video-player.js';

const PROFILE = {
  clips: {
    idle: { webm: '/idle.webm', mov: '/idle.mov', poster: '/idle.png', duration: 10 },
    wave: { webm: '/wave.webm', poster: '/wave.png', duration: 5 },
  },
} as unknown as DesktopPetVideoProfile;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(reducedMotion = false, canPlayHevc = false) {
  const layers = [document.createElement('video'), document.createElement('video')] as const;
  const player = new PetVideoPlayer(layers, PROFILE, { reducedMotion, canPlayHevc });
  const ready = (video: HTMLVideoElement) => video.onloadeddata?.(new Event('loadeddata'));
  return { layers, player, ready };
}

describe('视频双缓冲播放器', () => {
  it('新片段就绪前旧片段留在前台；就绪后才换前台，旧片段暂停且不再通知播完', () => {
    const { layers, player, ready } = setup();
    const firstEnded = vi.fn();
    player.play({ clip: 'idle', loop: false, mirror: false, onEnded: firstEnded });
    ready(layers[1]);
    expect(layers[1].dataset.petFront).toBe('true');
    player.play({ clip: 'wave', loop: false, mirror: true });
    expect(layers[1].dataset.petFront).toBe('true');
    expect(layers[0].dataset.petFront).toBeUndefined();
    ready(layers[0]);
    expect(layers[0].dataset.petFront).toBe('true');
    expect(layers[1].dataset.petFront).toBeUndefined();
    expect(layers[1].onended).toBeNull();
    expect(layers[0].style.transform).toBe('scaleX(-1)');
    expect(player.clip).toBe('wave');
    expect(firstEnded).not.toHaveBeenCalled();
  });

  it('打断式切换硬切：两层都标记为不做透明度过渡', () => {
    const { layers, player, ready } = setup();
    player.play({ clip: 'idle', loop: true, mirror: false });
    ready(layers[1]);
    expect(layers[1].dataset.petCut).toBe('false');
    player.play({ clip: 'wave', loop: false, mirror: false, crossfade: false });
    ready(layers[0]);
    expect(layers[0].dataset.petCut).toBe('true');
    expect(layers[1].dataset.petCut).toBe('true');
  });

  it('一次片段播完通知一次，循环片段不通知', () => {
    const { layers, player, ready } = setup();
    const onEnded = vi.fn();
    player.play({ clip: 'wave', loop: false, mirror: false, onEnded });
    ready(layers[1]);
    layers[1].onended?.(new Event('ended'));
    expect(onEnded).toHaveBeenCalledOnce();
    player.play({ clip: 'idle', loop: true, mirror: false, onEnded });
    ready(layers[0]);
    expect(layers[0].loop).toBe(true);
    expect(layers[0].onended).toBeNull();
  });

  it('加载失败时当前片段继续显示，隔一秒交还播完；期间有新请求就不交还', () => {
    const { layers, player } = setup();
    const onEnded = vi.fn();
    player.play({ clip: 'wave', loop: false, mirror: false, onEnded });
    layers[1].onerror?.(new Event('error'));
    vi.advanceTimersByTime(900);
    expect(onEnded).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onEnded).toHaveBeenCalledOnce();
    const later = vi.fn();
    player.play({ clip: 'wave', loop: false, mirror: false, onEnded: later });
    layers[1].onerror?.(new Event('error'));
    player.play({ clip: 'idle', loop: true, mirror: false });
    vi.advanceTimersByTime(2_000);
    expect(later).not.toHaveBeenCalled();
  });

  it('十秒仍未就绪按加载失败处理', () => {
    const { player } = setup();
    const onEnded = vi.fn();
    player.play({ clip: 'wave', loop: false, mirror: false, onEnded });
    vi.advanceTimersByTime(11_100);
    expect(onEnded).toHaveBeenCalledOnce();
  });

  it('减少动态效果：停在首帧，不播放也不通知播完', () => {
    const { layers, player, ready } = setup(true);
    const onEnded = vi.fn();
    player.play({ clip: 'wave', loop: false, mirror: false, onEnded });
    ready(layers[1]);
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(layers[1].onended).toBeNull();
  });

  it('能播 HEVC 时用 mov，否则或没有 mov 时用 webm', () => {
    expect(petVideoSourceOf(PROFILE.clips.idle!, true)).toBe('/idle.mov');
    expect(petVideoSourceOf(PROFILE.clips.idle!, false)).toBe('/idle.webm');
    expect(petVideoSourceOf(PROFILE.clips.wave!, true)).toBe('/wave.webm');
  });
});

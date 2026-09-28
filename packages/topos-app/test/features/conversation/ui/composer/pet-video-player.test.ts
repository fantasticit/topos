import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DesktopPetVideoProfile } from '@topos/plugin-desktop-pet/browser';

import {
  canPlayHevcAlpha,
  PET_VIDEO_CROSSFADE_MS,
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
  vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue('maybe');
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

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('视频双缓冲播放器', () => {
  it('首段就绪前带海报的第一层在前台，首段装在另一层', () => {
    const { layers, player } = setup();
    expect(layers[0].dataset.petFront).toBe('true');
    player.play({ clip: 'idle', loop: true, mirror: false });
    expect(layers[0].dataset.petFront).toBe('true');
    expect(layers[1].getAttribute('src')).toBe('/idle.webm');
  });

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
    expect(layers[1].dataset.petFront).not.toBe('true');
    expect(layers[1].onended).toBeNull();
    expect(layers[0].style.transform).toBe('scaleX(-1)');
    expect(player.clip).toBe('wave');
    expect(firstEnded).not.toHaveBeenCalled();
  });

  it('自然衔接：新前台淡入，旧层垫在下面保持不透明，淡入结束才隐藏', () => {
    const { layers, player, ready } = setup();
    player.play({ clip: 'idle', loop: true, mirror: false, crossfade: false });
    ready(layers[1]);
    player.play({ clip: 'wave', loop: false, mirror: false, crossfade: true });
    ready(layers[0]);
    expect(layers[0].dataset.petCut).toBe('false');
    expect(layers[1].dataset.petFront).toBe('leaving');
    vi.advanceTimersByTime(PET_VIDEO_CROSSFADE_MS);
    expect(layers[1].dataset.petFront).toBeUndefined();
  });

  it('淡入未结束又要切换：垫底层立刻收起再装新片段', () => {
    const { layers, player, ready } = setup();
    player.play({ clip: 'idle', loop: true, mirror: false });
    ready(layers[1]);
    player.play({ clip: 'wave', loop: false, mirror: false, crossfade: true });
    ready(layers[0]);
    player.play({ clip: 'idle', loop: true, mirror: false });
    expect(layers[1].dataset.petFront).toBeUndefined();
  });

  it('打断式切换硬切：新前台不过渡，旧层立刻隐藏', () => {
    const { layers, player, ready } = setup();
    player.play({ clip: 'idle', loop: true, mirror: false });
    ready(layers[1]);
    player.play({ clip: 'wave', loop: false, mirror: false, crossfade: false });
    ready(layers[0]);
    expect(layers[0].dataset.petCut).toBe('true');
    expect(layers[1].dataset.petFront).toBeUndefined();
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

  it('连续失败逐次加倍退避；失败后的下一次切换硬切，成功后退避复位', () => {
    const { layers, player, ready } = setup();
    const onEnded = vi.fn();
    player.play({ clip: 'wave', loop: false, mirror: false, onEnded });
    layers[1].onerror?.(new Event('error'));
    vi.advanceTimersByTime(1_000);
    expect(onEnded).toHaveBeenCalledTimes(1);
    player.play({ clip: 'wave', loop: false, mirror: false, onEnded });
    layers[1].onerror?.(new Event('error'));
    vi.advanceTimersByTime(1_900);
    expect(onEnded).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    expect(onEnded).toHaveBeenCalledTimes(2);
    player.play({ clip: 'idle', loop: true, mirror: false, crossfade: true });
    ready(layers[1]);
    expect(layers[1].dataset.petCut).toBe('true');
  });

  it('播放被拒或前台片段中途出错：退避后交还播完，动作链不会停住', async () => {
    const { layers, player, ready } = setup();
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new Error('NotAllowed'));
    const onEnded = vi.fn();
    player.play({ clip: 'wave', loop: false, mirror: false, onEnded });
    ready(layers[1]);
    await flush();
    vi.advanceTimersByTime(1_000);
    expect(onEnded).toHaveBeenCalledOnce();
    const later = vi.fn();
    player.play({ clip: 'idle', loop: true, mirror: false, onEnded: later });
    ready(layers[0]);
    await flush();
    layers[0].onerror?.(new Event('error'));
    vi.advanceTimersByTime(2_000);
    expect(later).toHaveBeenCalledOnce();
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

  it('只有 WebKit 内核选 HEVC：Chromium 系即便说能播 hvc1 也不选', () => {
    const probe = document.createElement('video');
    const safari =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
    const edge = `${safari.replace('605.1.15', '537.36')} Chrome/130.0 Safari/537.36 Edg/130.0`;
    expect(canPlayHevcAlpha(probe, safari)).toBe(true);
    expect(canPlayHevcAlpha(probe, edge)).toBe(false);
  });
});

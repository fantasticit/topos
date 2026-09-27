import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PetVideoDeck } from '@/features/conversation/ui/composer/pet-video-deck.js';

function video(): HTMLVideoElement {
  const element = document.createElement('video');
  vi.spyOn(element, 'load').mockImplementation(() => undefined);
  vi.spyOn(element, 'pause').mockImplementation(() => undefined);
  vi.spyOn(element, 'play').mockResolvedValue(undefined);
  return element;
}

describe('桌宠透明视频双槽播放器', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('目标动作就绪前保留旧前台，就绪后只留下一个前台', () => {
    const first = video();
    const second = video();
    const deck = new PetVideoDeck(first, second);

    deck.play({ generation: 1, src: '/idle.webm', loop: false, playbackRate: 0.5 });
    first.dispatchEvent(new Event('loadeddata'));
    expect(first.dataset.petVideoFront).toBe('true');
    expect(first.playbackRate).toBe(0.5);

    deck.play({ generation: 2, src: '/waving.webm', loop: false });
    expect(first.dataset.petVideoFront).toBe('true');
    expect(second.dataset.petVideoFront).toBeUndefined();

    second.dispatchEvent(new Event('loadeddata'));
    expect(first.dataset.petVideoFront).toBeUndefined();
    expect(second.dataset.petVideoFront).toBe('true');
    expect(first.pause).toHaveBeenCalledTimes(1);
  });

  it('连续请求使旧加载和旧 ended 失效', () => {
    const first = video();
    const second = video();
    const complete = vi.fn();
    const deck = new PetVideoDeck(first, second);

    deck.play({ generation: 1, src: '/idle.webm', loop: false, onComplete: complete });
    first.dispatchEvent(new Event('loadeddata'));
    deck.play({ generation: 2, src: '/waving.webm', loop: false, onComplete: complete });
    deck.play({ generation: 3, src: '/jumping.webm', loop: false, onComplete: complete });

    second.dispatchEvent(new Event('loadeddata'));
    expect(second.getAttribute('src')).toBe('/jumping.webm');
    expect(second.dataset.petVideoGeneration).toBe('3');

    first.dispatchEvent(new Event('ended'));
    expect(complete).not.toHaveBeenCalled();
    second.dispatchEvent(new Event('ended'));
    expect(complete).toHaveBeenCalledOnce();
    expect(complete).toHaveBeenCalledWith(3);
  });

  it('同一外部 generation 切换任务动作时，旧前台 ended 也不能提前收尾', () => {
    const first = video();
    const second = video();
    const complete = vi.fn();
    const deck = new PetVideoDeck(first, second);

    deck.play({ generation: 1, src: '/working.webm', loop: false, onComplete: complete });
    first.dispatchEvent(new Event('loadeddata'));
    deck.play({ generation: 1, src: '/waiting.webm', loop: false, onComplete: complete });
    first.dispatchEvent(new Event('ended'));

    expect(complete).not.toHaveBeenCalled();
    second.dispatchEvent(new Event('loadeddata'));
    second.dispatchEvent(new Event('ended'));
    expect(complete).toHaveBeenCalledOnce();
  });

  it('减少动态效果与页面隐藏都会停住两个槽', () => {
    const first = video();
    const second = video();
    const deck = new PetVideoDeck(first, second);

    deck.play({ generation: 1, src: '/running.webm', loop: true, reducedMotion: true });
    expect(first.play).not.toHaveBeenCalled();
    expect(first.pause).toHaveBeenCalled();
    expect(first.load).not.toHaveBeenCalled();
    expect(first.dataset.petVideoFront).toBeUndefined();

    deck.setVisible(false);
    expect(first.pause).toHaveBeenCalled();
    expect(second.pause).toHaveBeenCalled();
  });

  it('销毁时解除两个槽的媒体生命周期', () => {
    const first = video();
    const second = video();
    const complete = vi.fn();
    const deck = new PetVideoDeck(first, second);

    deck.play({ generation: 1, src: '/idle.webm', loop: false, onComplete: complete });
    first.dispatchEvent(new Event('loadeddata'));
    deck.dispose();
    first.dispatchEvent(new Event('ended'));

    expect(complete).not.toHaveBeenCalled();
    expect(first.getAttribute('src')).toBeNull();
    expect(second.getAttribute('src')).toBeNull();
  });
});

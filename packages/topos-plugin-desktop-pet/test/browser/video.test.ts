import { describe, expect, it } from 'vitest';

import { petVideoProfileOf } from '@/browser/video.js';

const MANIFEST = {
  renderer: 'topos-video',
  id: 'demo',
  canvas: { width: 640, height: 360, feetY: 330, hitBox: [200, 50, 440, 335] },
  clips: {
    idle: { duration: 10.04 },
    'look-around': { duration: 9 },
    walk: { duration: 10 },
    'click-joy': { duration: 6 },
    'status-working': { duration: 10 },
  },
  animations: {
    idle: ['idle'],
    turn: ['look-around'],
    drag: ['dragged'],
    clicks: ['click-joy', 'click-missing'],
    touch: { head: ['click-joy'], feet: ['nope'] },
    moves: [{ clip: 'walk', leadSec: 1.75, tailSec: 2 }],
    categories: [
      { id: 'small', weight: 30, actions: ['stretch'] },
      { id: 'text', weight: 10, actions: ['click-joy'], noMirror: true },
    ],
    workStatus: { working: ['status-working'], error: ['status-error'] },
  },
  weights: { idle: 50, turn: 5, move: 15 },
};

const PRESENT = new Set(['idle', 'look-around', 'walk', 'click-joy', 'status-working']);
const urlOf = (clip: string, ext: string) =>
  PRESENT.has(clip) && !(clip === 'walk' && ext === 'mov') ? `/pets/${clip}.${ext}` : undefined;

describe('视频宠物清单', () => {
  it('校验成运行时档案：片段地址齐全，缺 mov 时只用 webm', () => {
    const profile = petVideoProfileOf(MANIFEST, urlOf);
    expect(profile?.clips.idle).toEqual({
      webm: '/pets/idle.webm',
      mov: '/pets/idle.mov',
      poster: '/pets/idle.png',
      duration: 10.04,
    });
    expect(profile?.clips.walk?.mov).toBeUndefined();
    expect(profile?.weights).toEqual({ idle: 50, turn: 5, move: 15 });
    expect(profile?.animations.moves).toEqual([
      { clip: 'walk', leadSec: 1.75, tailSec: 2, minDist: 120, maxDist: 320 },
    ]);
  });

  it('剔除引用了但文件不存在的片段，空了的池与分类一并去掉', () => {
    const animations = petVideoProfileOf(MANIFEST, urlOf)?.animations;
    expect(animations?.clicks).toEqual(['click-joy']);
    expect(animations?.drag).toEqual([]);
    expect(animations?.touch).toEqual({ head: ['click-joy'] });
    expect(animations?.categories).toEqual([
      { id: 'text', weight: 10, actions: ['click-joy'], noMirror: true },
    ]);
    expect(animations?.workStatus).toEqual({ working: ['status-working'] });
  });

  it('没有 idle 片段或素材类型不对时不产出档案', () => {
    expect(
      petVideoProfileOf(MANIFEST, (clip, ext) => (clip === 'idle' ? undefined : urlOf(clip, ext))),
    ).toBeUndefined();
    expect(petVideoProfileOf({ ...MANIFEST, renderer: 'other' }, urlOf)).toBeUndefined();
    expect(petVideoProfileOf(null, urlOf)).toBeUndefined();
  });

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])('拒绝遗留版本字段 %s', (field) => {
    expect(petVideoProfileOf({ ...MANIFEST, [field]: 3 }, urlOf)).toBeUndefined();
    expect(
      petVideoProfileOf(
        {
          ...MANIFEST,
          clips: { ...MANIFEST.clips, idle: { ...MANIFEST.clips.idle, [field]: 3 } },
        },
        urlOf,
      ),
    ).toBeUndefined();
    expect(
      petVideoProfileOf(
        {
          ...MANIFEST,
          animations: {
            ...MANIFEST.animations,
            moves: [{ ...MANIFEST.animations.moves[0], [field]: 3 }],
          },
        },
        urlOf,
      ),
    ).toBeUndefined();
  });
});

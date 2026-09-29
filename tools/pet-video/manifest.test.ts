import { describe, expect, test } from 'vitest';

import { mergePetManifest, petVersionFieldPath } from './manifest.mjs';

describe('清单合并', () => {
  test('只重建部分片段时，没重建的旧片段与手调的动画池、权重都保留', () => {
    const existing = {
      clips: { idle: { duration: 10 }, wave: { duration: 6 } },
      animations: { idle: ['idle'], clicks: ['wave'] },
      weights: { idle: 50, turn: 5, move: 5 },
    };
    const merged = mergePetManifest(existing, {
      id: 'maid',
      name: '女仆',
      description: '',
      durations: { idle: 9.5 },
      animations: { idle: ['idle'], clicks: [] },
    });
    expect(merged.clips).toEqual({ idle: { duration: 9.5 }, wave: { duration: 6 } });
    expect(merged.animations).toEqual(existing.animations);
    expect(merged.weights).toEqual(existing.weights);
    const renderer: 'topos-video' = merged.renderer;
    expect(renderer).toBe('topos-video');
    expect(merged.renderer).toBe('topos-video');
    expect(merged).not.toHaveProperty('schemaVersion');
  });

  test.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝旧清单任意层级的版本字段 %s',
    (field) => {
      const existing = {
        clips: { idle: { duration: 10, [field]: 3 } },
        animations: { idle: ['idle'] },
        weights: { idle: 50, turn: 5, move: 5 },
      };
      const next = {
        id: 'maid',
        name: '女仆',
        description: '',
        durations: { idle: 9.5 },
        animations: { idle: ['idle'] },
      };

      expect(petVersionFieldPath(existing)).toBe(`pet.json.clips.idle.${field}`);
      expect(() => mergePetManifest(existing, next)).toThrow('宠物包没有格式版本');
    },
  );
});

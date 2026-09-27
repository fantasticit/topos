import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { BUILT_IN_ANIMATED_PETS } from '@/features/preferences/model/desktop-pet-catalog.js';

/** 生产资产目录；与 `@/assets/pets` 指向同一处。 */
const PETS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../src/assets/pets',
);

/** 只读 WebP 容器头拿画布尺寸，覆盖 VP8X（扩展）、VP8L（无损）、VP8（有损）三种编码。 */
function webpSize(bytes: Buffer): { width: number; height: number } {
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
  expect(bytes.toString('ascii', 8, 12)).toBe('WEBP');
  const chunk = bytes.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
  }
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8 ') {
    return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
  }
  throw new Error(`未知的 WebP 块：${chunk}`);
}

const HD_PETS = BUILT_IN_ANIMATED_PETS.filter(
  (pet): pet is (typeof BUILT_IN_ANIMATED_PETS)[number] & { readonly hdSpritesheet: string } =>
    'hdSpritesheet' in pet,
);

describe('内置 v2 桌宠图集', () => {
  it.each(BUILT_IN_ANIMATED_PETS.map((pet) => [pet.id] as const))(
    '%s 是完整的 8×11 图集，而不是 8×9 中间产物',
    (id) => {
      const size = webpSize(readFileSync(path.join(PETS_DIR, `${id}.webp`)));

      expect(size).toEqual({ width: 8 * 192, height: 11 * 208 });
    },
  );

  it.each(BUILT_IN_ANIMATED_PETS.map((pet) => [pet.id, pet.spritesheet] as const))(
    '%s 的预览图集引用的正是以自身 id 命名的资产',
    (id, spritesheet) => {
      expect(spritesheet).toMatch(new RegExp(`/pets/${id}\\.webp(\\?|$)`, 'u'));
    },
  );

  it('成熟系十四只都随包提供高清图集', () => {
    expect(HD_PETS.map((pet) => pet.id)).toEqual([
      'azure-muse',
      'crimson-reverie',
      'rose-maid',
      'neon-rose',
      'blush-lady',
      'astral-weaver',
      'obsidian-secretary',
      'midnight-diva',
      'neon-agent',
      'crimson-hostess',
      'rain-detective',
      'starship-medic',
      'demon-manager',
      'lazy-landlady',
    ]);
  });

  it.each(HD_PETS.map((pet) => [pet.id, pet.hdSpritesheet] as const))(
    '%s 的高清图集是同一 8×11 网格的整数倍像素密度',
    (id, hdSpritesheet) => {
      expect(hdSpritesheet).toMatch(new RegExp(`/pets/hd/${id}\\.webp(\\?|$)`, 'u'));
      const size = webpSize(readFileSync(path.join(PETS_DIR, 'hd', `${id}.webp`)));
      const density = size.width / (8 * 192);

      expect(Number.isInteger(density)).toBe(true);
      expect(density).toBeGreaterThanOrEqual(2);
      expect(size.height).toBe(11 * 208 * density);
    },
  );

  const AURA_PETS = BUILT_IN_ANIMATED_PETS.filter(
    (
      pet,
    ): pet is (typeof BUILT_IN_ANIMATED_PETS)[number] & {
      readonly aura: { readonly halo: string; readonly particles: string };
    } => 'aura' in pet,
  );

  it('全部二十只内置宠物都登记了自身主题光效', () => {
    expect(AURA_PETS.map((pet) => pet.id)).toEqual([
      'mai-senpai',
      'obsidian-bunny',
      'cyber-succubus',
      'crimson-fox-agent',
      'nocturne-catgirl',
      'urban-witch',
      'azure-muse',
      'crimson-reverie',
      'rose-maid',
      'neon-rose',
      'blush-lady',
      'astral-weaver',
      'obsidian-secretary',
      'midnight-diva',
      'neon-agent',
      'crimson-hostess',
      'rain-detective',
      'starship-medic',
      'demon-manager',
      'lazy-landlady',
    ]);
  });

  it('全部二十只登记九类独立动作，方向步态至少十二姿势', () => {
    for (const pet of BUILT_IN_ANIMATED_PETS) {
      expect(pet.motion?.renderer).toBe('topos-webgl-v1');
      expect(pet.motion?.actions).toHaveLength(9);
      for (const action of pet.motion?.actions ?? []) {
        expect(action.strip).toMatch(
          new RegExp(`/pets/motion/${pet.id}/row-${String(action.row)}\\.webp(\\?|$)`, 'u'),
        );
        expect(action.textureFrameCount).toBeGreaterThanOrEqual(
          action.row === 1 || action.row === 2 ? 12 : 4,
        );
        expect(action.onceFrameCount).toBe(action.textureFrameCount);
        expect(action.fps).toBe(action.row === 1 || action.row === 2 ? 6 : 3);
        expect(action.interpolate).toBe(false);
        expect(action.blockedBlendFrames).toEqual([]);
      }
      expect(pet.videoMotion?.renderer).toBe('topos-video-v1');
      expect(pet.videoMotion?.actions).toHaveLength(9);
    }
  });

  it.each(BUILT_IN_ANIMATED_PETS.map((pet) => [pet.id, pet] as const))(
    '%s 的高密度动作纹理都能解码且尺寸匹配二维帧布局',
    (id, pet) => {
      for (const action of pet.motion?.actions ?? []) {
        const columns = action.textureColumns ?? action.textureFrameCount;
        const rows = Math.ceil(action.textureFrameCount / columns);
        const size = webpSize(
          readFileSync(path.join(PETS_DIR, 'motion', id, `row-${String(action.row)}.webp`)),
        );
        expect(size).toEqual({
          width: columns * 192 * pet.motion!.pixelRatio,
          height: rows * 208 * pet.motion!.pixelRatio,
        });
      }
    },
  );

  it.each(BUILT_IN_ANIMATED_PETS.map((pet) => [pet.id, pet] as const))(
    '%s 的九个动作都有独立 WebM 与 2× Retina 海报',
    (id, pet) => {
      for (const action of pet.videoMotion?.actions ?? []) {
        const video = readFileSync(
          path.join(PETS_DIR, 'video', id, `row-${String(action.row)}.webm`),
        );
        const poster = readFileSync(
          path.join(PETS_DIR, 'video', id, `poster-${String(action.row)}.webp`),
        );
        expect(video.subarray(0, 4)).toEqual(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
        expect(webpSize(poster)).toEqual({ width: 384, height: 416 });
      }
    },
  );

  it('正式视频清单保留原生独立姿态，不使用停帧或帧融合', () => {
    const manifest = JSON.parse(
      readFileSync(path.join(PETS_DIR, 'video', 'video-motion-manifest.json'), 'utf8'),
    ) as {
      canvas: { width: number; height: number };
      mediaFps: number;
      playbackRate: number;
      pets: Array<{
        id: string;
        source: 'hd' | 'standard-upscaled';
        actions: Array<{
          row: number;
          independentPoses: number;
          sequence: number[];
          mediaDurationSeconds: number;
          playbackDurationSeconds: number;
        }>;
      }>;
    };

    expect(manifest.canvas).toEqual({ width: 384, height: 416 });
    expect(manifest.mediaFps).toBe(12);
    expect(manifest.playbackRate).toBe(0.25);
    expect(manifest.pets).toHaveLength(BUILT_IN_ANIMATED_PETS.length);
    for (const pet of manifest.pets) {
      expect(pet.actions).toHaveLength(9);
      for (const action of pet.actions) {
        expect(action.independentPoses).toBeGreaterThanOrEqual(4);
        expect(new Set(action.sequence).size).toBe(action.independentPoses);
        expect(action.sequence.every((frame) => frame < action.independentPoses)).toBe(true);
        expect(action.playbackDurationSeconds).toBeCloseTo(
          action.mediaDurationSeconds / manifest.playbackRate,
        );
      }
    }
  });

  it.each(
    AURA_PETS.flatMap((pet) =>
      (['halo', 'particles'] as const).map((layer) => [pet.id, layer, pet.aura[layer]] as const),
    ),
  )('%s 的 %s 光效图层是以自身 id 命名、与高清单格同尺寸的 WebP', (id, layer, url) => {
    expect(url).toMatch(new RegExp(`/pets/aura/${id}-${layer}\\.webp(\\?|$)`, 'u'));
    const size = webpSize(readFileSync(path.join(PETS_DIR, 'aura', `${id}-${layer}.webp`)));

    expect(size).toEqual({ width: 576, height: 624 });
  });

  it.each(BUILT_IN_ANIMATED_PETS.map((pet) => [pet.id, pet] as const))(
    '%s 仍保持 v2 图集协议，动作隔离不改变安装格式',
    (_id, pet) => {
      expect(pet.schemaVersion).toBe(2);
      expect(pet.spriteVersionNumber).toBe(2);
      expect(pet.columns).toBe(8);
      expect(pet.rows).toBe(11);
    },
  );
});

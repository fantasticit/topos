import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { desktopPetRowFrameCount } from '@/features/conversation/model/desktop-pet-motion.js';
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

  it('成熟系六只都登记了主题光效', () => {
    expect(AURA_PETS.map((pet) => pet.id)).toEqual([
      'azure-muse',
      'crimson-reverie',
      'rose-maid',
      'neon-rose',
      'blush-lady',
      'astral-weaver',
    ]);
  });

  it('为全部二十只内置宠物登记 Topos WebGL 动作清单', () => {
    expect(
      BUILT_IN_ANIMATED_PETS.filter((pet) => pet.motion?.renderer === 'topos-webgl-v1').map(
        (pet) => pet.id,
      ),
    ).toEqual([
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

  it('为被重影门槛拒绝的条带边登记硬切帧，高清六只无需硬切', () => {
    const blocked = Object.fromEntries(
      BUILT_IN_ANIMATED_PETS.map((pet) => [
        pet.id,
        pet.motion?.actions.map((action) => action.blockedBlendFrames) ?? [],
      ]),
    );
    expect(blocked['crimson-fox-agent']?.[4]).toEqual([2, 5, 8, 11]);
    expect(blocked['nocturne-catgirl']?.[2]).toEqual([2, 5, 8, 14, 20]);
    expect(
      Object.entries(blocked)
        .filter(([, rows]) => rows.some((row) => row.length > 0))
        .map(([id]) => id),
    ).toEqual([
      'mai-senpai',
      'obsidian-bunny',
      'cyber-succubus',
      'crimson-fox-agent',
      'nocturne-catgirl',
      'urban-witch',
    ]);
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
    '%s 为 row 0–8 各带一条 Topos 动作条带，单格与所用图集同密度',
    (id, pet) => {
      expect(pet.schemaVersion).toBe(2);
      expect(pet.motion?.schemaVersion).toBe(1);
      expect(pet.motion?.renderer).toBe('topos-webgl-v1');
      const actions = pet.motion?.actions;
      expect(actions).toHaveLength(9);
      const density = 'hdSpritesheet' in pet ? 3 : 1;
      actions?.forEach((action, row) => {
        expect(action.strip).toMatch(
          new RegExp(`/pets/smooth/${id}/row-${String(row)}\\.webp(\\?|$)`, 'u'),
        );
        expect(action.fps).toBe([10, 15, 15, 12, 15, 10, 10, 12, 12][row]);
        const size = webpSize(
          readFileSync(path.join(PETS_DIR, 'smooth', id, `row-${String(row)}.webp`)),
        );
        const frameCount = desktopPetRowFrameCount(row) * 3;
        const textureColumns = action.textureColumns ?? frameCount;
        expect(size).toEqual({
          width: textureColumns * 192 * density,
          height: Math.ceil(frameCount / textureColumns) * 208 * density,
        });
      });
    },
  );
});

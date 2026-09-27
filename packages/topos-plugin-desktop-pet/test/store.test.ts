import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';

import {
  installUserPet,
  motionManifestProblem,
  petManifestProblem,
  readUserPets,
} from '../src/index.js';

const roots: string[] = [];
const appPetAssets = path.resolve(import.meta.dirname, '../../topos-app/src/assets/pets');
const spritesheet = fs.readFileSync(path.join(appPetAssets, 'mai-senpai.webp'));
const manifest = {
  schemaVersion: 1,
  spriteVersionNumber: 2,
  id: 'cloud-fox',
  name: '云狐',
  description: '安静陪伴任务的云朵小狐。',
  spritesheet: 'spritesheet.webp',
  columns: 8,
  rows: 11,
  cellWidth: 192,
  cellHeight: 208,
};

const actionIds = [
  'idle',
  'run-right',
  'run-left',
  'wave',
  'jump',
  'failed',
  'waiting',
  'working',
  'review',
] as const;
const textureFrameCounts = [6, 8, 8, 4, 5, 8, 6, 6, 6] as const;
const onceFrameCounts = [5, 7, 7, 4, 5, 7, 5, 5, 5] as const;

const motion = {
  schemaVersion: 1,
  renderer: 'topos-webgl-v1',
  cellWidth: 192,
  cellHeight: 208,
  pixelRatio: 1,
  actions: actionIds.map((id, row) => ({
    id,
    row,
    strip: `motion/row-${String(row)}.webp`,
    keyFrameCount: Math.min(row === 3 ? 4 : 6, textureFrameCounts[row]!),
    textureFrameCount: textureFrameCounts[row]!,
    textureColumns: 4,
    loopFrameCount: textureFrameCounts[row]!,
    onceFrameCount: onceFrameCounts[row]!,
    fps: 24,
    interpolate: false,
    blockedBlendFrames: [],
  })),
};

async function stripsOf(profile: {
  readonly pixelRatio: number;
  readonly actions: readonly {
    readonly strip: string;
    readonly textureColumns: number;
    readonly textureFrameCount: number;
  }[];
}): Promise<Record<string, Uint8Array>> {
  const entries = await Promise.all(
    profile.actions.map(async (action) => {
      const columns = action.textureColumns;
      const width = columns * 192 * profile.pixelRatio;
      const height = Math.ceil(action.textureFrameCount / columns) * 208 * profile.pixelRatio;
      const bytes = await sharp({
        create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
      })
        .webp()
        .toBuffer();
      return [action.strip, bytes] as const;
    }),
  );
  return Object.fromEntries(entries);
}

const nativeManifest = {
  schemaVersion: 2,
  id: 'cloud-fox-hd',
  name: '高清云狐',
  description: '使用 Topos 原生动作条带的云狐。',
  spritesheet: 'spritesheet.webp',
  columns: 8,
  rows: 11,
  cellWidth: 192,
  cellHeight: 208,
  motion: 'motion.json',
};

const videoMotion = {
  schemaVersion: 1,
  renderer: 'topos-video-v1',
  actions: actionIds.map((id, row) => ({
    id,
    row,
    src: `motion/row-${String(row)}.webm`,
    poster: `motion/poster-${String(row)}.webp`,
  })),
};

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('桌面宠物包', () => {
  it('拒绝不是 v2 8×11 的清单', () => {
    expect(petManifestProblem({ ...manifest, spriteVersionNumber: 1 })).toContain('必须为 2');
    expect(petManifestProblem({ ...manifest, rows: 8 })).toContain('8 列 × 11 行');
  });

  it('安装后能从用户宠物目录重新列出', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-'));
    roots.push(home);
    await installUserPet(home, { manifest, spritesheet });
    expect(readUserPets(home)).toMatchObject([
      { id: 'cloud-fox', name: '云狐', origin: 'user', spriteVersionNumber: 2 },
    ]);
    expect(readUserPets(home)[0]?.spritesheet).toMatch(/^data:image\/webp;base64,/);
  });

  it('校验 Topos 原生九动作清单与目标内容帧率', () => {
    expect(motionManifestProblem(motion)).toBeUndefined();
    expect(motionManifestProblem({ ...motion, actions: motion.actions.slice(0, 8) })).toContain(
      '9 个标准动作',
    );
    expect(
      motionManifestProblem({
        ...motion,
        actions: motion.actions.map((action, index) =>
          index === 1 ? { ...action, fps: 7 } : action,
        ),
      }),
    ).toContain('8–30 FPS');
    expect(
      motionManifestProblem({
        ...motion,
        actions: motion.actions.map((action, index) =>
          index === 1 ? { ...action, strip: 'motion/row-2.webp' } : action,
        ),
      }),
    ).toContain('strip 路径无效');
    expect(
      motionManifestProblem({
        ...motion,
        actions: motion.actions.map((action, index) =>
          index === 1 ? { ...action, keyFrameCount: 9 } : action,
        ),
      }),
    ).toContain('不能超过');
    expect(
      motionManifestProblem({
        ...motion,
        pixelRatio: 3,
        actions: motion.actions.map((action) => ({ ...action, textureColumns: 4 })),
      }),
    ).toBeUndefined();
    expect(
      motionManifestProblem({
        ...motion,
        actions: motion.actions.map((action, index) =>
          index === 1 ? { ...action, textureColumns: 73 } : action,
        ),
      }),
    ).toContain('textureColumns');
  });

  it('接受透明视频九动作清单，并拒绝错序或非 WebM 动作', () => {
    expect(motionManifestProblem(videoMotion)).toBeUndefined();
    expect(
      motionManifestProblem({
        ...videoMotion,
        actions: videoMotion.actions.map((action, index) =>
          index === 1 ? { ...action, id: 'run-left' } : action,
        ),
      }),
    ).toContain('run-right');
    expect(
      motionManifestProblem({
        ...videoMotion,
        actions: videoMotion.actions.map((action, index) =>
          index === 1 ? { ...action, src: 'motion/row-1.mp4' } : action,
        ),
      }),
    ).toContain('WebM');
  });

  it('安装视频动作包后返回可直接播放的媒体 URL', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-video-'));
    roots.push(home);
    const poster = await sharp(spritesheet)
      .extract({ left: 0, top: 0, width: 192, height: 208 })
      .webp()
      .toBuffer();
    const webm = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00]);
    const media = Object.fromEntries(
      videoMotion.actions.flatMap((action) => [
        [action.src, webm],
        [action.poster, poster],
      ]),
    );

    await installUserPet(home, {
      manifest: { ...nativeManifest, id: 'video-cloud-fox' },
      spritesheet,
      motion: videoMotion,
      media,
    });

    const installed = readUserPets(home)[0];
    expect(installed?.motion?.renderer).toBe('topos-video-v1');
    expect(installed?.motion?.actions[0]).toMatchObject({ id: 'idle', row: 0 });
    expect(installed?.motion?.actions[0]).toMatchObject({
      src: expect.stringMatching(/^data:video\/webm;base64,/u),
      poster: expect.stringMatching(/^data:image\/webp;base64,/u),
    });
  });

  it('安装 schemaVersion 2 包后保留动作条带，供 WebGL 自动使用', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-native-'));
    roots.push(home);
    const strips = await stripsOf(motion);
    await installUserPet(home, {
      manifest: nativeManifest,
      spritesheet,
      motion,
      strips,
    });

    const installed = readUserPets(home)[0];
    expect(installed).toMatchObject({ id: 'cloud-fox-hd', schemaVersion: 2 });
    expect(installed?.motion?.renderer).toBe('topos-webgl-v1');
    expect(installed?.motion?.actions).toHaveLength(9);
    if (installed?.motion?.renderer !== 'topos-webgl-v1') {
      throw new Error('测试宠物没有保留 WebGL 动作。');
    }
    expect(installed.motion.actions[1]).toMatchObject({ fps: 24, textureFrameCount: 8 });
    expect(installed.motion.actions[1]?.strip).toMatch(/^data:image\/webp;base64,/);
  });

  it('安装按 12 列换行的高清动作纹理，并保留二维布局元数据', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-tiled-'));
    roots.push(home);
    const tiledMotion = {
      ...motion,
      pixelRatio: 2,
      actions: motion.actions.map((action) => ({ ...action, textureColumns: 4 })),
    };
    const strips = await stripsOf(tiledMotion);

    await installUserPet(home, {
      manifest: { ...nativeManifest, id: 'tiled-secretary' },
      spritesheet: fs.readFileSync(path.join(appPetAssets, 'obsidian-secretary.webp')),
      motion: tiledMotion,
      strips,
    });

    expect(readUserPets(home)[0]?.motion?.actions[1]).toMatchObject({
      textureFrameCount: 8,
      textureColumns: 4,
    });
  });

  it('拒绝伪造 WebP，失败更新不会破坏旧安装', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-atomic-'));
    roots.push(home);
    await installUserPet(home, { manifest, spritesheet });
    await expect(
      installUserPet(home, {
        manifest: { ...manifest, name: '损坏更新' },
        spritesheet: new Uint8Array([82, 73, 70, 70]),
      }),
    ).rejects.toThrow(/完整的 WebP/u);
    expect(readUserPets(home)[0]?.name).toBe('云狐');
  });

  it('拒绝只有合法画布头、没有可解码图像数据的伪 WebP', async () => {
    const fake = Buffer.alloc(30);
    fake.write('RIFF', 0, 'ascii');
    fake.writeUInt32LE(22, 4);
    fake.write('WEBPVP8X', 8, 'ascii');
    fake.writeUInt32LE(10, 16);
    fake.writeUIntLE(1535, 24, 3);
    fake.writeUIntLE(2287, 27, 3);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-fake-webp-'));
    roots.push(home);
    await expect(installUserPet(home, { manifest, spritesheet: fake })).rejects.toThrow(
      /图像数据/u,
    );
  });

  it('拒绝带五字节伪 VP8 数据块的 WebP', async () => {
    const fake = Buffer.alloc(44);
    fake.write('RIFF', 0, 'ascii');
    fake.writeUInt32LE(36, 4);
    fake.write('WEBPVP8X', 8, 'ascii');
    fake.writeUInt32LE(10, 16);
    fake.writeUIntLE(1535, 24, 3);
    fake.writeUIntLE(2287, 27, 3);
    fake.write('VP8 ', 30, 'ascii');
    fake.writeUInt32LE(5, 34);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-fake-vp8-'));
    roots.push(home);
    await expect(installUserPet(home, { manifest, spritesheet: fake })).rejects.toThrow(
      /图像数据/u,
    );
  });

  it('拒绝只有关键帧头、没有压缩分区的 VP8 空壳', async () => {
    const fake = Buffer.alloc(48);
    fake.write('RIFF', 0, 'ascii');
    fake.writeUInt32LE(40, 4);
    fake.write('WEBPVP8X', 8, 'ascii');
    fake.writeUInt32LE(10, 16);
    fake.writeUIntLE(1535, 24, 3);
    fake.writeUIntLE(2287, 27, 3);
    fake.write('VP8 ', 30, 'ascii');
    fake.writeUInt32LE(10, 34);
    fake.set([0, 0, 0, 0x9d, 0x01, 0x2a], 38);
    fake.writeUInt16LE(1536, 44);
    fake.writeUInt16LE(2288, 46);
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-empty-vp8-'));
    roots.push(home);
    await expect(installUserPet(home, { manifest, spritesheet: fake })).rejects.toThrow(
      /图像数据/u,
    );
  });

  it('用真实 WebP 解码器拒绝结构合法但压缩数据损坏的文件', async () => {
    const fake = Buffer.from(
      'UklGRioAAABXRUJQVlA4WAoAAAAAAAAA/wUA7wgAVlA4IAwAAAAgAACdASoABvAIAAA=',
      'base64',
    );
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-corrupt-stream-'));
    roots.push(home);
    await expect(installUserPet(home, { manifest, spritesheet: fake })).rejects.toThrow(
      /无法解码/u,
    );
  });
});

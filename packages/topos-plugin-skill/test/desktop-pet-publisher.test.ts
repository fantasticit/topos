import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { BUILTIN_SKILLS_DIR } from '@/assets';

const roots: string[] = [];
const actions = [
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

function chunk(type: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, 'ascii');
  head.writeUInt32LE(payload.length, 4);
  return Buffer.concat([
    head,
    payload,
    payload.length % 2 === 0 ? Buffer.alloc(0) : Buffer.alloc(1),
  ]);
}

function emptyWebp(width: number, height: number): Buffer {
  const extended = Buffer.alloc(10);
  extended.writeUIntLE(width - 1, 4, 3);
  extended.writeUIntLE(height - 1, 7, 3);
  const image = Buffer.alloc(10);
  image.set([0x9d, 0x01, 0x2a], 3);
  image.writeUInt16LE(width, 6);
  image.writeUInt16LE(height, 8);
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', extended), chunk('VP8 ', image)]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

function forgedWebp(width: number, height: number): Buffer {
  const extended = Buffer.alloc(10);
  extended.writeUIntLE(width - 1, 4, 3);
  extended.writeUIntLE(height - 1, 7, 3);
  const image = Buffer.alloc(12);
  image[0] = 0x20;
  image.set([0x9d, 0x01, 0x2a], 3);
  image.writeUInt16LE(width, 6);
  image.writeUInt16LE(height, 8);
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', extended), chunk('VP8 ', image)]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}

const petAssets = path.resolve(import.meta.dirname, '../../topos-plugin-desktop-pet/assets/pets');
const textureFrameCounts = [54, 72, 72, 36, 45, 72, 54, 54, 54] as const;

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-skill-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, 'motion'));
  fs.writeFileSync(
    path.join(root, 'pet.json'),
    JSON.stringify({
      id: 'cloud-fox',
      name: '云狐',
      description: '测试宠物',
      spritesheet: 'spritesheet.webp',
      columns: 8,
      rows: 11,
      cellWidth: 192,
      cellHeight: 208,
      motion: 'motion.json',
    }),
  );
  fs.copyFileSync(path.join(petAssets, 'mai-senpai.webp'), path.join(root, 'spritesheet.webp'));
  fs.writeFileSync(
    path.join(root, 'motion.json'),
    JSON.stringify({
      renderer: 'topos-webgl',
      cellWidth: 192,
      cellHeight: 208,
      pixelRatio: 1,
      actions: actions.map((id, row) => ({
        id,
        row,
        strip: `motion/row-${String(row)}.webp`,
        keyFrameCount: 6,
        textureFrameCount: textureFrameCounts[row],
        textureColumns: 12,
        loopFrameCount: textureFrameCounts[row],
        onceFrameCount: textureFrameCounts[row],
        fps: 24,
        interpolate: false,
        blockedBlendFrames: [],
      })),
    }),
  );
  for (let row = 0; row < actions.length; row += 1) {
    fs.copyFileSync(
      path.join(petAssets, `smooth/mai-senpai/row-${String(row)}.webp`),
      path.join(root, `motion/row-${String(row)}.webp`),
    );
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('桌宠技能发布工具', () => {
  it('无需 Topos 源码即可校验并生成安装清单', () => {
    const source = fixture();
    const output = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-release-'));
    roots.push(output);
    const script = path.join(BUILTIN_SKILLS_DIR, 'create-desktop-pet/scripts/publish-pet.mjs');

    const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });
    expect(checked.status).toBe(0);
    const published = spawnSync(process.execPath, [script, 'publish', source, output], {
      encoding: 'utf8',
    });
    expect(published.status).toBe(0);

    const release = JSON.parse(
      fs.readFileSync(path.join(output, 'cloud-fox/release.json'), 'utf8'),
    ) as { readonly renderer: string; readonly files: Readonly<Record<string, string>> };
    expect(release.renderer).toBe('topos-webgl');
    expect(Object.keys(release.files)).toHaveLength(12);
    expect(release).not.toHaveProperty('schemaVersion');
  });

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝把版本字段 %s 带进宠物包',
    (field) => {
      const source = fixture();
      const manifestPath = path.join(source, 'pet.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, [field]: 2 }));
      const script = path.join(BUILTIN_SKILLS_DIR, 'create-desktop-pet/scripts/publish-pet.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝把版本字段 %s 藏进宠物元数据',
    (field) => {
      const source = fixture();
      const manifestPath = path.join(source, 'pet.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, metadata: { [field]: 2 } }));
      const script = path.join(BUILTIN_SKILLS_DIR, 'create-desktop-pet/scripts/publish-pet.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝把版本字段 %s 带进动作项',
    (field) => {
      const source = fixture();
      const motionPath = path.join(source, 'motion.json');
      const motion = JSON.parse(fs.readFileSync(motionPath, 'utf8')) as {
        actions: Record<string, unknown>[];
      };
      motion.actions[0] = { ...motion.actions[0], [field]: 2 };
      fs.writeFileSync(motionPath, JSON.stringify(motion));
      const script = path.join(BUILTIN_SKILLS_DIR, 'create-desktop-pet/scripts/publish-pet.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝把版本字段 %s 藏进动作项元数据',
    (field) => {
      const source = fixture();
      const motionPath = path.join(source, 'motion.json');
      const motion = JSON.parse(fs.readFileSync(motionPath, 'utf8')) as {
        actions: Record<string, unknown>[];
      };
      motion.actions[0] = { ...motion.actions[0], metadata: { [field]: 2 } };
      fs.writeFileSync(motionPath, JSON.stringify(motion));
      const script = path.join(BUILTIN_SKILLS_DIR, 'create-desktop-pet/scripts/publish-pet.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝把版本字段 %s 带进动作清单',
    (field) => {
      const source = fixture();
      const motionPath = path.join(source, 'motion.json');
      const motion = JSON.parse(fs.readFileSync(motionPath, 'utf8')) as Record<string, unknown>;
      fs.writeFileSync(motionPath, JSON.stringify({ ...motion, [field]: 2 }));
      const script = path.join(BUILTIN_SKILLS_DIR, 'create-desktop-pet/scripts/publish-pet.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it('拒绝只有尺寸头、没有可解码图像载荷的 WebP', () => {
    const source = fixture();
    fs.writeFileSync(path.join(source, 'spritesheet.webp'), emptyWebp(1536, 2288));
    const script = path.join(BUILTIN_SKILLS_DIR, 'create-desktop-pet/scripts/publish-pet.mjs');

    const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

    expect(checked.status).not.toBe(0);
    expect(checked.stderr).toContain('缺少完整的 WebP 图像数据');
  });

  it('拒绝结构看似完整但实际无法解码的伪造 WebP', () => {
    const source = fixture();
    fs.writeFileSync(path.join(source, 'spritesheet.webp'), forgedWebp(1536, 2288));
    const script = path.join(BUILTIN_SKILLS_DIR, 'create-desktop-pet/scripts/publish-pet.mjs');

    const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

    expect(checked.status).not.toBe(0);
    expect(checked.stderr).toContain('无法解码为 WebP');
  });
});

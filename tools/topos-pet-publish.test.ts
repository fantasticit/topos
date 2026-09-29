import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

const roots: string[] = [];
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
const textureFrameCounts = [54, 72, 72, 36, 45, 72, 54, 54, 54] as const;
const petAssets = path.resolve(
  import.meta.dirname,
  '../packages/topos-plugin-desktop-pet/assets/pets',
);

function fixture(versionField: string = 'schemaVersion'): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-formal-pet-'));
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
      [versionField]: 2,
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
      actions: actionIds.map((id, row) => ({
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
  for (let row = 0; row < actionIds.length; row += 1) {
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

describe('正式桌面宠物发布工具', () => {
  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝宠物包里的遗留版本字段 %s',
    (field) => {
      const source = fixture(field);
      const script = path.resolve(import.meta.dirname, 'topos-pet-publish.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝宠物元数据里的遗留版本字段 %s',
    (field) => {
      const source = fixture();
      const manifestPath = path.join(source, 'pet.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      delete manifest.schemaVersion;
      fs.writeFileSync(manifestPath, JSON.stringify({ ...manifest, metadata: { [field]: 2 } }));
      const script = path.resolve(import.meta.dirname, 'topos-pet-publish.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝动作项里的遗留版本字段 %s',
    (field) => {
      const source = fixture();
      const manifestPath = path.join(source, 'pet.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      delete manifest.schemaVersion;
      fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      const motionPath = path.join(source, 'motion.json');
      const motion = JSON.parse(fs.readFileSync(motionPath, 'utf8')) as {
        actions: Record<string, unknown>[];
      };
      motion.actions[0] = { ...motion.actions[0], [field]: 2 };
      fs.writeFileSync(motionPath, JSON.stringify(motion));
      const script = path.resolve(import.meta.dirname, 'topos-pet-publish.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝动作项元数据里的遗留版本字段 %s',
    (field) => {
      const source = fixture();
      const manifestPath = path.join(source, 'pet.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      delete manifest.schemaVersion;
      fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      const motionPath = path.join(source, 'motion.json');
      const motion = JSON.parse(fs.readFileSync(motionPath, 'utf8')) as {
        actions: Record<string, unknown>[];
      };
      motion.actions[0] = { ...motion.actions[0], metadata: { [field]: 2 } };
      fs.writeFileSync(motionPath, JSON.stringify(motion));
      const script = path.resolve(import.meta.dirname, 'topos-pet-publish.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );

  it.each(['version', 'schemaVersion', 'spriteVersionNumber'])(
    '拒绝动作清单里的遗留版本字段 %s',
    (field) => {
      const source = fixture();
      const manifestPath = path.join(source, 'pet.json');
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      delete manifest.schemaVersion;
      fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      const motionPath = path.join(source, 'motion.json');
      const motion = JSON.parse(fs.readFileSync(motionPath, 'utf8')) as Record<string, unknown>;
      fs.writeFileSync(motionPath, JSON.stringify({ ...motion, [field]: 2 }));
      const script = path.resolve(import.meta.dirname, 'topos-pet-publish.mjs');

      const checked = spawnSync(process.execPath, [script, 'check', source], { encoding: 'utf8' });

      expect(checked.status).not.toBe(0);
      expect(checked.stderr).toContain('宠物包没有格式版本');
    },
  );
});

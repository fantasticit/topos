import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  installUserPet,
  motionManifestProblem,
  petManifestProblem,
  readUserPets,
} from '../src/index.js';

const roots: string[] = [];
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
    keyFrameCount: row === 3 ? 4 : 6,
    textureFrameCount: row === 3 ? 12 : 18,
    loopFrameCount: row === 3 ? 12 : 18,
    onceFrameCount: row === 3 ? 10 : 16,
    fps: row === 1 || row === 2 || row === 4 ? 15 : 12,
    interpolate: true,
    blockedBlendFrames: [],
  })),
};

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

  it('安装后能从用户宠物目录重新列出', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-'));
    roots.push(home);
    installUserPet(home, { manifest, spritesheet: new Uint8Array([82, 73, 70, 70]) });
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
          index === 1 ? { ...action, fps: 8 } : action,
        ),
      }),
    ).toContain('10–30 FPS');
    expect(
      motionManifestProblem({
        ...motion,
        actions: motion.actions.map((action, index) =>
          index === 1 ? { ...action, strip: 'motion/row-2.webp' } : action,
        ),
      }),
    ).toContain('strip 路径无效');
  });

  it('安装 schemaVersion 2 包后保留动作条带，供 WebGL 自动使用', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-pet-native-'));
    roots.push(home);
    const strips = Object.fromEntries(
      motion.actions.map((action) => [action.strip, new Uint8Array([82, 73, 70, 70, action.row])]),
    );
    installUserPet(home, {
      manifest: nativeManifest,
      spritesheet: new Uint8Array([82, 73, 70, 70]),
      motion,
      strips,
    });

    const installed = readUserPets(home)[0];
    expect(installed).toMatchObject({ id: 'cloud-fox-hd', schemaVersion: 2 });
    expect(installed?.motion?.renderer).toBe('topos-webgl-v1');
    expect(installed?.motion?.actions).toHaveLength(9);
    expect(installed?.motion?.actions[1]).toMatchObject({ fps: 15, textureFrameCount: 18 });
    expect(installed?.motion?.actions[1]?.strip).toMatch(/^data:image\/webp;base64,/);
  });
});

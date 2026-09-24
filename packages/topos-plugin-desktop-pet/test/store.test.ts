import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { installUserPet, petManifestProblem, readUserPets } from '../src/index.js';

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
});

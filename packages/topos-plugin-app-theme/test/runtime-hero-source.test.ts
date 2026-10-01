import {
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { PathResolver } from '@topos/core';

import { workspaceHeroSource } from '@/runtime.js';
import { MAX_HERO_BYTES } from '@/store.js';

const roots: string[] = [];
const resolver: PathResolver = {
  realpath: (target) => realpathSync.native(target),
  readlink: (target) => readlinkSync(target),
};

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'topos-app-theme-hero-'));
  roots.push(root);
  return { root, hero: workspaceHeroSource(root, resolver) };
}

describe('主题插件的工作区壁纸来源', () => {
  it('按文件内容识别媒体类型并交回原始字节', async () => {
    const { root, hero } = fixture();
    const bytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    writeFileSync(path.join(root, 'hero.bin'), bytes);

    await expect(hero('hero.bin')).resolves.toEqual({ bytes, mediaType: 'image/png' });
  });

  it('文件不是受支持的图片时明确返回空结果', async () => {
    const { root, hero } = fixture();
    writeFileSync(path.join(root, 'hero.txt'), 'not an image');

    await expect(hero('hero.txt')).resolves.toBeUndefined();
  });

  it('读取前拒绝超过上限的文件', async () => {
    const { root, hero } = fixture();
    const target = path.join(root, 'oversized.png');
    writeFileSync(target, '');
    truncateSync(target, MAX_HERO_BYTES + 1);

    await expect(hero('oversized.png')).rejects.toThrow(`超过壁纸上限 ${String(MAX_HERO_BYTES)}`);
  });
});

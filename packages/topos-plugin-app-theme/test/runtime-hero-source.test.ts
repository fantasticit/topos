import {
  mkdirSync,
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
import { MAX_HERO_BYTES, readUserSkin, writeUserSkin, type StoredSkin } from '@/store.js';
import { userThemesLocation } from '@/user-themes.js';

/** 用例里的主题目录落点：缺省用户名下的平台 dataDir。 */
const themesAt = (home: string) => userThemesLocation({ home }, 'local');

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

  it('路径在读取时不是普通文件则明确返回空结果', async () => {
    const { root, hero } = fixture();
    mkdirSync(path.join(root, 'hero-dir'));

    await expect(hero('hero-dir')).resolves.toBeUndefined();
  });

  it('读取前拒绝超过上限的文件', async () => {
    const { root, hero } = fixture();
    const target = path.join(root, 'oversized.png');
    writeFileSync(target, '');
    truncateSync(target, MAX_HERO_BYTES + 1);

    await expect(hero('oversized.png')).rejects.toThrow(`超过壁纸上限 ${String(MAX_HERO_BYTES)}`);
  });

  it.each([
    ['png', 'image/png', '89504e470d0a1a0a'],
    ['jpg', 'image/jpeg', 'ffd8ff00'],
    ['gif', 'image/gif', '474946383961'],
    ['bmp', 'image/bmp', '424d0000'],
    ['webp', 'image/webp', '524946460000000057454250'],
  ])('%s 从工作区读取、持久化再读回时保持真实媒体类型', async (ext, mediaType, hex) => {
    const { root, hero } = fixture();
    const bytes = Buffer.from(hex, 'hex');
    writeFileSync(path.join(root, `hero.${ext}`), bytes);
    const source = await hero(`hero.${ext}`);
    const skin: StoredSkin = {
      schemaVersion: 1,
      id: `theme-${ext}`,
      name: `Theme ${ext}`,
      origin: 'user',
      appearance: 'dark',
      hero: `data:${source?.mediaType ?? 'missing'};base64,${Buffer.from(source?.bytes ?? []).toString('base64')}`,
      colors: { accent: '#336699', secondary: '#557799', surface: '#101820', text: '#F0F4F8' },
    };

    expect(source?.mediaType).toBe(mediaType);
    writeUserSkin(themesAt(root), skin);
    expect(readUserSkin(themesAt(root), skin.id)?.hero).toBe(
      `data:${mediaType};base64,${bytes.toString('base64')}`,
    );
  });
});

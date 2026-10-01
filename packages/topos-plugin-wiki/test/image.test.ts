import { mkdtempSync, mkdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readWikiImage } from '@/image.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function fixture(): { readonly root: string; readonly wiki: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'topos-wiki-image-'));
  const wiki = path.join(root, 'wiki');
  mkdirSync(wiki);
  roots.push(root);
  return { root, wiki };
}

describe('知识库图片读取边界', () => {
  it('只读取 wiki 目录内的受支持图片并返回数据地址', async () => {
    const { root, wiki } = fixture();
    const bytes = Buffer.from('89504e470d0a1a0a', 'hex');
    mkdirSync(path.join(wiki, 'assets'));
    writeFileSync(path.join(wiki, 'assets', 'cover.PNG'), bytes);

    await expect(readWikiImage(root, 'assets/cover.PNG')).resolves.toBe(
      `data:image/png;base64,${bytes.toString('base64')}`,
    );
  });

  it.each(['../outside.png', 'assets/./cover.png', 'assets/readme.txt'])(
    '拒绝非法或不受支持的相对路径：%s',
    async (relative) => {
      const { root } = fixture();

      await expect(readWikiImage(root, relative)).rejects.toMatchObject({
        code: 'WIKI_IMAGE_INVALID',
      });
    },
  );

  it('拒绝路径中的符号链接', async () => {
    const { root, wiki } = fixture();
    const outside = path.join(root, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'cover.png'), 'image');
    symlinkSync(outside, path.join(wiki, 'assets'));

    await expect(readWikiImage(root, 'assets/cover.png')).rejects.toMatchObject({
      code: 'WIKI_IMAGE_INVALID',
    });
  });

  it('拒绝超过 8 MB 预览上限的图片', async () => {
    const { root, wiki } = fixture();
    const target = path.join(wiki, 'large.png');
    writeFileSync(target, '');
    truncateSync(target, 8 * 1024 * 1024 + 1);

    await expect(readWikiImage(root, 'large.png')).rejects.toMatchObject({
      code: 'WIKI_IMAGE_LIMIT',
    });
  });
});

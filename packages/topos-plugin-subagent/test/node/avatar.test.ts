import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { readPackageAvatar } from '@/node/avatar';

describe('插件包头像读取边界', () => {
  it('仅从已加载包读取白名单图片，拒绝未知包与向包外的软链', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-plugin-avatar-'));
    const root = path.join(home, 'plugin');
    await mkdir(root);
    const process = createProcessContext({ home });
    const packages = [{ root, manifest: { id: 'expert' } }];
    try {
      await writeFile(path.join(root, 'avatar.png'), 'image');
      await writeFile(path.join(home, 'secret.png'), 'secret');
      await symlink('../secret.png', path.join(root, 'escape.png'));
      expect(await readPackageAvatar(process, packages, 'expert', 'avatar.png')).toEqual({
        mediaType: 'image/png',
        bytes: Buffer.from('image').toString('base64'),
      });
      await expect(
        readPackageAvatar(process, packages, 'absent', 'avatar.png'),
      ).rejects.toMatchObject({ code: 'SUMMON_NOT_FOUND' });
      await expect(
        readPackageAvatar(process, packages, 'expert', 'escape.png'),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
      await expect(
        readPackageAvatar(process, packages, 'expert', '../secret.png'),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    } finally {
      process.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});

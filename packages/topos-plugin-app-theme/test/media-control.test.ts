import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import { appThemeControl } from '@/control.js';

describe('壁纸控制入口', () => {
  it('真实导入、选择、合成与重置接到插件控制面，失败不改变旧选择', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-media-control-'));
    const runtime = createProcessContext({ home, homedir: home });
    const changed = vi.fn();
    const context = {
      home,
      runtime,
      userId: 'u1',
      clientAppearance: { changed, read: () => ({}), write: () => undefined },
    };
    const call = (method: string, params = {}) => appThemeControl.handle(context, method, params);
    try {
      const source = path.join(home, '背景.png');
      await writeFile(
        source,
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==',
          'base64',
        ),
      );
      const asset = (await call('theme.media.import', {
        source,
        displayName: '背景',
        jobId: 'one',
      })) as { id: string };
      expect(await call('theme.media.status', { jobId: 'one' })).toMatchObject({
        phase: 'completed',
      });
      await call('theme.media.select', { id: asset.id });
      await call('theme.media.configure', { composition: { visibility: 20, blurPx: 4 } });
      expect(await call('theme.media.list')).toMatchObject({
        selectedId: asset.id,
        composition: { visibility: 20, blurPx: 4 },
        externalSource: 'not-connected',
      });
      await expect(
        call('theme.media.import', {
          source: path.join(home, 'missing.png'),
          displayName: '失败',
          jobId: 'two',
        }),
      ).rejects.toMatchObject({ code: 'MEDIA_OPERATION_FAILED' });
      expect(await call('theme.media.list')).toMatchObject({ selectedId: asset.id });
      expect(await call('theme.media.reset')).toMatchObject({
        selectedId: null,
        assets: [expect.objectContaining({ id: asset.id })],
      });
      await call('theme.media.select', { id: 'bundled:morning' });
      await expect(call('theme.media.remove', { id: 'bundled:morning' })).rejects.toMatchObject({
        code: 'MEDIA_BUNDLED_READONLY',
      });
      expect(changed).toHaveBeenCalled();
      const imported = (await call('theme.media.import-bytes', {
        base64: Buffer.from(
          await import('node:fs/promises').then((fs) => fs.readFile(source)),
        ).toString('base64'),
        displayName: '浏览器导入',
        jobId: 'three',
      })) as { id: string };
      expect(imported.id).toBe(asset.id);
      const payload = await import('node:fs/promises').then((fs) => fs.readFile(source));
      const transfer = (await call('theme.media.transfer.begin', {
        bytes: payload.length,
        sha256: createHash('sha256').update(payload).digest('hex'),
      })) as { id: string };
      await call('theme.media.transfer.append', {
        id: transfer.id,
        index: 0,
        base64: payload.toString('base64'),
      });
      const uploaded = (await call('theme.media.transfer.finish', {
        id: transfer.id,
        displayName: '分块导入',
      })) as { id: string };
      expect(uploaded.id).toBe(asset.id);
    } finally {
      await runtime.dispose();
      await rm(home, { recursive: true, force: true });
    }
  });
});

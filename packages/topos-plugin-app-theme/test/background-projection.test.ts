import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import { handleMediaControl } from '@/media-control.js';
import { readBundledWallpaper } from '@/bundled-media.js';
import { readBackgroundProjection } from '@/background-projection.js';

it('背景投影来自实际资源，明确无背景覆盖旧主题，恢复保留媒体', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-background-'));
  const runtime = createProcessContext({ home, homedir: home });
  const context = { home, runtime, userId: 'u1' };
  try {
    expect(await readBackgroundProjection(context)).toEqual([]);
    await handleMediaControl(context, 'theme.media.select', {
      id: 'bundled:morning',
      playback: 'dynamic',
    });
    const projection = await readBackgroundProjection(context);
    expect(projection[0]).toMatchObject({
      kind: 'image',
      contrastMode: 'average',
      playback: 'dynamic',
      visibility: 37,
      darkVisibility: 27,
    });
    expect(projection[0]?.src?.startsWith('data:image/webp;base64,')).toBe(true);
    expect(projection[0]?.poster).toBeUndefined();
    expect(projection[0]?.focalPoint).toEqual(
      (await readBundledWallpaper('bundled:morning')).focalPoint,
    );
    await handleMediaControl(context, 'theme.media.select', { id: null });
    expect(await readBackgroundProjection(context)).toMatchObject([{ kind: 'none' }]);
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

it('大视频只投影真实封面，避免超过控制消息上限而断开整个界面连接', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-background-limit-'));
  const runtime = createProcessContext({ home, homedir: home });
  const context = { home, runtime, userId: 'u1' };
  try {
    const { mediaOwner } = await import('@/media-control.js');
    const owner = mediaOwner(context);
    await owner.ready;
    const bytes = Buffer.alloc(17 * 1024 * 1024);
    Buffer.from([0, 0, 0, 20, 102, 116, 121, 112, 109, 112, 52, 50]).copy(bytes);
    const source = async function* () {
      yield bytes;
    };
    const poster = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==',
      'base64',
    );
    const asset = await owner.library.import(source(), '大视频', { posterBytes: poster });
    await owner.library.select(asset.id, 'dynamic');
    const projection = await readBackgroundProjection(context);
    expect(projection[0]).toMatchObject({
      kind: 'image',
      playback: 'static',
      contrastMode: 'average',
    });
    expect(projection[0]?.src?.startsWith('data:image/png;base64,')).toBe(true);
    expect(JSON.stringify(projection).length).toBeLessThan(32 * 1024 * 1024);
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

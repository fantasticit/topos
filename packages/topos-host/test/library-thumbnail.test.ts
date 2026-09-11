/**
 * `library.thumbnail`：**转录里那张缩略图的取件口**。
 *
 * 与 `library.retrieve` 分成两条方法，理由是量级：那一条回的是整份原件（现场那张
 * 1.9 MB 的截图），这一条回的是一张几十 KB 的派生图。合成一条"带参数的方法"等于让
 * 这个量级差取决于一个可选参数——而忘了传的那一方看不出任何异常。
 *
 * 三档结果各守一条：**接了提供方并出了图**、**接了但出不来**、**这套装配就没接**。
 * 第三档不许说成第二档：前者该退回文件行，后者该说得出"这张图为什么没有缩略图"。
 */
import { describe, expect, it, vi } from 'vitest';

import { thumbnailArtifact } from '@/library-thumbnail.js';
import type { PreviewOutcome, PreviewSeam } from '@topos/core';

const ARTIFACT = {
  id: 'a1',
  name: 'shot.png',
  kind: 'image',
  mediaType: 'image/png',
  bytes: 1_921_492,
  digest: 'sha256-a1',
  createdAt: 1,
  labels: [],
  origin: { runId: 'r1' },
  locator: 'blob://a1',
};

function libraryOf(kind: 'available' | 'missing' | 'cleaned', name = ARTIFACT.name) {
  return {
    get: async () =>
      kind === 'available' ? { kind, entry: { artifact: { ...ARTIFACT, name } } } : { kind },
  } as never;
}

function seamOf(outcome: PreviewOutcome): PreviewSeam {
  return { providers: ['image-thumbnail@1'], preview: async () => outcome };
}

const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

describe('产物缩略图取件', () => {
  it('接缝给了缩略图就回内容，媒体类型按字节签名认', async () => {
    const get = vi.fn(async () => PNG);

    const result = await thumbnailArtifact(
      libraryOf('available'),
      'a1',
      seamOf({
        descriptor: { kind: 'image', mediaType: 'image/png', name: 'shot.png', bytes: 1 },
        provider: 'image-thumbnail@1',
        preview: { thumbnail: 'blob://thumb' },
      }),
      { get },
    );

    expect(result).toEqual({
      state: 'ready',
      mediaType: 'image/png',
      bytes: Buffer.from(PNG).toString('base64'),
    });
    expect(get).toHaveBeenCalledWith('blob://thumb');
  });

  it('这套装配没接图片提供方时答「没有这一档」，不冒充「出不来」', async () => {
    const result = await thumbnailArtifact(
      libraryOf('available'),
      'a1',
      seamOf({
        descriptor: { kind: 'image', mediaType: 'image/png', name: 'shot.png', bytes: 1 },
        degraded: 'no-provider',
      }),
      { get: async () => PNG },
    );

    expect(result).toEqual({ state: 'none' });
  });

  it('接了提供方但出不来时答「出不来」，界面据此说得出下一步', async () => {
    const failed = await thumbnailArtifact(
      libraryOf('available'),
      'a1',
      seamOf({
        descriptor: { kind: 'image', mediaType: 'image/png', name: 'shot.png', bytes: 1 },
        provider: 'image-thumbnail@1',
        degraded: 'provider-failed',
        failure: '读不到',
      }),
      { get: async () => PNG },
    );
    const empty = await thumbnailArtifact(
      libraryOf('available'),
      'a1',
      seamOf({
        descriptor: { kind: 'image', mediaType: 'image/png', name: 'shot.png', bytes: 1 },
        provider: 'image-thumbnail@1',
        degraded: 'provider-empty',
      }),
      { get: async () => PNG },
    );

    expect(failed).toEqual({ state: 'unavailable' });
    expect(empty).toEqual({ state: 'unavailable' });
  });

  it('派生内容自己丢了时答「出不来」，不把整次取件打成故障', async () => {
    const result = await thumbnailArtifact(
      libraryOf('available'),
      'a1',
      seamOf({
        descriptor: { kind: 'image', mediaType: 'image/png', name: 'shot.png', bytes: 1 },
        provider: 'image-thumbnail@1',
        preview: { thumbnail: 'blob://thumb' },
      }),
      {
        get: async () => {
          throw new Error('对象库里没有这一份');
        },
      },
    );

    expect(result).toEqual({ state: 'unavailable' });
  });

  it('认不出是什么图就不回内容——拼不出画得出来的 data URL', async () => {
    const result = await thumbnailArtifact(
      // 名字也说不出话的那一档：签名不认、扩展名也不认。
      libraryOf('available', 'blob.bin'),
      'a1',
      seamOf({
        descriptor: { kind: 'image', mediaType: 'image/png', name: 'blob.bin', bytes: 1 },
        provider: 'image-thumbnail@1',
        preview: { thumbnail: 'blob://thumb' },
      }),
      { get: async () => Uint8Array.from([1, 2, 3, 4]) },
    );

    expect(result).toEqual({ state: 'unavailable' });
  });

  it('没有接缝或没有对象库时答「没有这一档」', async () => {
    expect(
      await thumbnailArtifact(libraryOf('available'), 'a1', undefined, { get: async () => PNG }),
    ).toEqual({ state: 'none' });
    expect(
      await thumbnailArtifact(
        libraryOf('available'),
        'a1',
        seamOf({
          descriptor: { kind: 'image', mediaType: 'image/png', name: 'shot.png', bytes: 1 },
          preview: { thumbnail: 'blob://thumb' },
        }),
        undefined,
      ),
    ).toEqual({ state: 'none' });
  });

  it('产物不在或内容已被清理时抛错，两句话各说各的', async () => {
    await expect(
      thumbnailArtifact(libraryOf('missing'), 'a1', undefined, undefined),
    ).rejects.toMatchObject({ code: 'LIBRARY_MISSING' });
    await expect(
      thumbnailArtifact(libraryOf('cleaned'), 'a1', undefined, undefined),
    ).rejects.toMatchObject({ code: 'LIBRARY_CLEANED' });
  });
});

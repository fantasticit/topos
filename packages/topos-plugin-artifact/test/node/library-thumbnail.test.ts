import { describe, expect, it } from 'vitest';

import type { PluginControlContext } from '@topos/plugin-node-api';

import type { ArtifactLibrary } from '@/library/library.js';
import { thumbnailArtifact } from '@/node/library-thumbnail.js';

const ARTIFACT = {
  id: 'a1',
  name: 'shot.png',
  kind: 'image',
  mediaType: 'image/png',
  bytes: 10,
  digest: 'sha256-a1',
  createdAt: 1,
  labels: [],
  origin: { sessionId: 's1', runId: 'r1', via: 'publish' },
  locator: 'blob://a1',
} as const;

function libraryOf(
  kind: 'available' | 'missing' | 'cleaned',
  name: string = ARTIFACT.name,
): ArtifactLibrary {
  return {
    get: async () =>
      kind === 'available' ? { kind, entry: { artifact: { ...ARTIFACT, name } } } : { kind },
  } as unknown as ArtifactLibrary;
}

function contextOf(options: {
  readonly outcome?: Readonly<Record<string, unknown>>;
  readonly bytes?: Uint8Array;
}): PluginControlContext {
  return {
    runtime: {
      preview: { preview: async () => options.outcome },
      blobs: { get: async () => options.bytes ?? new Uint8Array() },
    },
  } as unknown as PluginControlContext;
}

describe('产物缩略图控制结果', () => {
  it('区分可用、提供方失败和未装配三种状态', async () => {
    const ready = await thumbnailArtifact(
      contextOf({
        outcome: { preview: { thumbnail: 'blob://thumb' } },
        bytes: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
      }),
      libraryOf('available'),
      'a1',
    );
    const unavailable = await thumbnailArtifact(
      contextOf({ outcome: { degraded: 'provider-failed' } }),
      libraryOf('available'),
      'a1',
    );
    const none = await thumbnailArtifact(
      contextOf({ outcome: { degraded: 'no-provider' } }),
      libraryOf('available'),
      'a1',
    );

    expect(ready).toEqual({
      state: 'ready',
      mediaType: 'image/png',
      bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64'),
    });
    expect(unavailable).toEqual({ state: 'unavailable' });
    expect(none).toEqual({ state: 'none' });
  });

  it('缺失与已清理保持不同的结构化错误', async () => {
    const context = contextOf({});
    await expect(thumbnailArtifact(context, libraryOf('missing'), 'a1')).rejects.toMatchObject({
      code: 'LIBRARY_MISSING',
    });
    await expect(thumbnailArtifact(context, libraryOf('cleaned'), 'a1')).rejects.toMatchObject({
      code: 'LIBRARY_CLEANED',
    });
  });

  it('派生字节不是可识别图片时不返回不可渲染的内容', async () => {
    const result = await thumbnailArtifact(
      contextOf({
        outcome: { preview: { thumbnail: 'blob://thumb' } },
        bytes: Uint8Array.from([1, 2, 3, 4]),
      }),
      libraryOf('available', 'blob.bin'),
      'a1',
    );

    expect(result).toEqual({ state: 'unavailable' });
  });

  it('平台未装配预览能力时无缩略图，派生内容丢失时保持可降级', async () => {
    const withoutPreview = await thumbnailArtifact(
      {} as PluginControlContext,
      libraryOf('available'),
      'a1',
    );
    const missingBlob = await thumbnailArtifact(
      {
        runtime: {
          preview: { preview: async () => ({ preview: { thumbnail: 'blob://missing' } }) },
          blobs: {
            get: async () => {
              throw new Error('missing blob');
            },
          },
        },
      } as unknown as PluginControlContext,
      libraryOf('available'),
      'a1',
    );

    expect(withoutPreview).toEqual({ state: 'none' });
    expect(missingBlob).toEqual({ state: 'unavailable' });
  });
});

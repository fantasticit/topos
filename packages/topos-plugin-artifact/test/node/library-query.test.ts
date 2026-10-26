import path from 'node:path';

import { describe, expect, it } from 'vitest';

import type { PluginControlContext } from '@topos/plugin-node-api';

import type { Artifact } from '@/artifact/types.js';
import type { ArtifactLibrary } from '@/library/library.js';
import {
  artifactQueryOf,
  deliveredPathOf,
  libraryPageOf,
  retrieveArtifact,
  retrieveArtifactChunk,
} from '@/node/library-query.js';

function artifact(name: string, sourcePath?: string): Artifact {
  return {
    id: 'a1',
    workspaceId: 'w1',
    name,
    kind: 'document',
    mediaType: 'text/plain',
    bytes: 1,
    digest: 'sha256-a1',
    createdAt: 1,
    labels: [],
    origin: {
      sessionId: 's1',
      runId: 'r1',
      via: 'publish',
      ...(sourcePath === undefined ? {} : { sourcePath }),
    },
    locator: 'blob://a1',
  };
}

describe('资料库查询边界', () => {
  it('交付路径只接受 out 内文件或绝对外部来源', () => {
    const root = path.resolve('/workspace');
    expect(deliveredPathOf(root, artifact('report.txt'))).toBe(
      path.join(root, 'out', 'report.txt'),
    );
    expect(deliveredPathOf(root, artifact('report/2024/q1.csv'))).toBe(
      path.join(root, 'out', 'report', '2024', 'q1.csv'),
    );
    expect(deliveredPathOf(root, artifact('../outside.txt'))).toBeUndefined();
    expect(
      deliveredPathOf(root, {
        ...artifact('orphan.bin'),
        origin: { ...artifact('orphan.bin').origin, via: 'recovered' },
      }),
    ).toBeUndefined();
    expect(
      deliveredPathOf(root, artifact('external.txt', 'relative/external.txt')),
    ).toBeUndefined();
    expect(deliveredPathOf(root, artifact('external.txt', '/external/report.txt'))).toBe(
      '/external/report.txt',
    );
  });

  it('查询参数保留过滤条件，并以完整结果计算总数后再限量', () => {
    expect(artifactQueryOf({ kind: 'document', sessionId: 's1', limit: 1 })).toEqual({
      kind: 'document',
      sessionId: 's1',
      limit: 1,
    });
    expect(
      libraryPageOf(
        [
          { id: 'old', createdAt: 1 },
          { id: 'new', createdAt: 2 },
        ],
        1,
      ),
    ).toEqual({ items: [{ id: 'new', createdAt: 2 }], total: 2 });
    expect(() => artifactQueryOf({ kind: 'unknown' })).toThrow(
      expect.objectContaining({ code: 'INVALID_PARAMS', rpcCode: -32602 }),
    );
  });

  it('优先返回派生预览，预览内容丢失时回退原始产物', async () => {
    const source = {
      ...artifact('deck.pptx'),
      mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
    const library = {
      get: async () => ({
        kind: 'available' as const,
        entry: { artifact: source, status: 'available' as const, pinned: false, superseded: false },
      }),
      fetch: async () => new TextEncoder().encode('office'),
    } as unknown as ArtifactLibrary;
    const outcome = {
      preview: {
        resource: { locator: 'preview-pdf', mediaType: 'application/pdf' },
      },
    };
    const context = (get: (locator: string) => Promise<Uint8Array>): PluginControlContext =>
      ({
        userId: 'u1',
        runtime: { preview: { preview: async () => outcome }, blobs: { get } },
      }) as never;

    const preview = await retrieveArtifact(
      context(async (locator) => new TextEncoder().encode(locator)),
      library,
      source.id,
    );
    const fallback = await retrieveArtifact(
      context(async () => {
        throw new Error('preview blob missing');
      }),
      library,
      source.id,
    );

    expect(preview).toMatchObject({
      mediaType: 'application/pdf',
      bytes: Buffer.from('preview-pdf').toString('base64'),
    });
    expect(fallback).toMatchObject({
      mediaType: source.mediaType,
      bytes: Buffer.from('office').toString('base64'),
      previewFailed: true,
    });
    const chunk = await retrieveArtifactChunk(
      context(async (locator) => {
        if (locator === 'preview-pdf') {
          throw new Error('preview blob missing');
        }
        return new TextEncoder().encode('office');
      }),
      library,
      source.id,
      0,
      6,
    );
    expect(chunk).toMatchObject({ mediaType: source.mediaType, previewFailed: true });
  });
});

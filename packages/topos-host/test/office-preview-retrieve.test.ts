import { describe, expect, it } from 'vitest';

import { retrieveArtifact } from '@/library-rpc.js';

describe('资料库取回 Office 预览', () => {
  it('提供方产出派生资源时返回派生媒体，不再把原始 Office 字节塞进 webview', async () => {
    const artifact = {
      id: 'artifact-1',
      workspaceId: 'workspace-1',
      name: 'deck.pptx',
      kind: 'document',
      mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      bytes: 6,
      digest: 'd'.repeat(64),
      locator: 'source-office',
      createdAt: 1,
      labels: [],
      origin: { sessionId: 'session-1', runId: 'run-1', via: 'publish' as const },
    };
    const library = {
      get: async () => ({
        kind: 'available' as const,
        entry: { artifact, status: 'available' as const, pinned: false, superseded: false },
      }),
      fetch: async () => new TextEncoder().encode('office'),
    };
    const payload = await retrieveArtifact(
      library as never,
      'artifact-1',
      {
        preview: async () => ({
          descriptor: {
            kind: 'document',
            mediaType: artifact.mediaType,
            name: artifact.name,
            bytes: 6,
          },
          provider: 'libreoffice-pdf@1',
          preview: { resource: { locator: 'preview-pdf', mediaType: 'application/pdf' } },
        }),
        providers: ['libreoffice-pdf@1'],
      },
      {
        get: async (locator) => new TextEncoder().encode(locator),
      },
    );

    expect(payload.mediaType).toBe('application/pdf');
    expect(Buffer.from(payload.bytes, 'base64').toString()).toBe('preview-pdf');
  });
});

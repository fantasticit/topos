import { describe, expect, it } from 'vitest';

import type { PluginControlContext } from '@topos/plugin-node-api';

import type { ArtifactLibrary } from '@/library/library.js';
import { revealArtifact } from '@/node/library-reveal.js';

describe('产物打开位置', () => {
  it('已清理的产物先报告快照不可取回，不给预览或下载的无效指引', async () => {
    const library = {
      get: async () => ({ kind: 'cleaned', entry: {} }),
    } as unknown as ArtifactLibrary;

    await expect(
      revealArtifact({} as PluginControlContext, library, 'workspace', 'artifact'),
    ).rejects.toMatchObject({ code: 'LIBRARY_CLEANED' });
  });
});

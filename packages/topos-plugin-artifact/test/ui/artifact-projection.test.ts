import { describe, expect, it } from 'vitest';
import { projectArtifact } from '@/ui/artifact-projection.js';

describe('插件自己的产物投影', () => {
  it('保留原始产物且只写本插件的行', () => {
    const artifact = { id: 'a1', name: 'report.md', bytes: 8, origin: { runId: 'r1' } };
    expect(
      projectArtifact(
        { type: 'artifact.published', artifact },
        { seq: 2, runId: 'r1', ownedRows: [] },
      ),
    ).toEqual([
      {
        op: 'upsert',
        row: {
          id: '@topos/plugin-artifact:a1',
          kind: 'extension',
          text: 'report.md',
          payload: artifact,
          placement: 'turnTail',
        },
      },
    ]);
    expect(
      projectArtifact({ type: 'artifact.published', artifact: {} }, { seq: 3, ownedRows: [] }),
    ).toEqual([]);
  });
});

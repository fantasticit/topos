import { expect, it } from 'vitest';
import { snapshotArtifact } from '@/artifact/publish.js';

function fixture() {
  const writes: Uint8Array[] = [];
  const deps = {
    workspaceId: 'workspace',
    newId: () => 'artifact',
    now: () => 1,
    blobs: {
      async put(content: Uint8Array) {
        writes.push(content);
        return { locator: 'snapshot', bytes: content.length };
      },
    },
  };
  const input = {
    name: 'index.html',
    content: new TextEncoder().encode('<!doctype html><title>FILE</title>'),
    origin: { sessionId: 'parent', runId: 'turn', via: 'publish' as const },
  };
  return { deps, input, writes };
}

it('保存明确的源文件位置与快照正文，正常交付仍不携带源文件字段', async () => {
  const f = fixture();
  const sourcePath = 'D:/project/index.html';
  const external = await snapshotArtifact(f.deps, {
    ...f.input,
    origin: { ...f.input.origin, sourcePath },
  });
  expect(external.origin.sourcePath).toBe(sourcePath);
  expect(external.mediaType).toBe('text/html');
  expect(f.writes[0]).toEqual(f.input.content);
  const native = await snapshotArtifact(f.deps, f.input);
  expect(native.origin).not.toHaveProperty('sourcePath');
});

it.each(['relative/index.html', '', 'D:/project/\0index.html'])(
  '非法源位置不产生快照：%s',
  async (sourcePath) => {
    const f = fixture();
    await expect(
      snapshotArtifact(f.deps, { ...f.input, origin: { ...f.input.origin, sourcePath } }),
    ).rejects.toThrow();
    expect(f.writes).toHaveLength(0);
  },
);

import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { expect, it, vi } from 'vitest';
import { createImportPreview, listCatalog } from '@/import-preview.js';
import { libraryAccess, libraryKey } from '@/library-storage.js';

it('下次读取目录清理过期预览及所属上传暂存，保留未过期预览、外部原件和固定快照', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 's4-preview-gc-'));
  const runtime = createProcessContext({ home });
  const access = libraryAccess({ home, runtime, userId: 'review' });
  const uploaded = path.join(access.root, 'imports', '.upload-review');
  const external = path.join(home, 'external');
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    for (const source of [uploaded, external]) {
      await mkdir(source, { recursive: true });
      await writeFile(path.join(source, 'SKILL.md'), '# guide');
    }
    const expired = await createImportPreview(access, { source: uploaded }, uploaded);
    clock.mockReturnValue(now + 11 * 60_000);
    const fresh = await createImportPreview(access, { source: external });
    await listCatalog(access, {});
    expect(
      await runtime.docs.read(libraryKey(access, `previews/${expired.previewId}.json`)),
    ).toBeNull();
    expect(await stat(uploaded).catch(() => null)).toBeNull();
    expect(await stat(external)).toBeDefined();
    expect(
      await runtime.docs.read(libraryKey(access, `previews/${fresh.previewId}.json`)),
    ).not.toBeNull();
    expect(
      await stat(path.join(access.root, 'snapshots', expired.items[0]!.resource.digest)),
    ).toBeDefined();
  } finally {
    clock.mockRestore();
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

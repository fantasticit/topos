import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { ensureLark } from '@/connectors/lark-cli/install.js';
import { larkRelease } from '@/connectors/lark-cli/release.js';
it('支持的桌面平台均选择独立且有固定校验值的发行资产', () => {
  const names = new Set<string>();
  for (const platform of ['darwin', 'win32']) {
    for (const arch of ['arm64', 'x64']) {
      const release = larkRelease(platform, arch);
      expect(release.checksum).toMatch(/^[a-f0-9]{64}$/u);
      names.add(release.name);
    }
  }
  expect(names.size).toBe(4);
  expect(() => larkRelease('win32', 'ia32')).toThrow();
});
it('损坏下载不会安装可执行文件，暂存目录会清理', async () => {
  const root = await mkdtemp(join(tmpdir(), 'topos-lark-install-'));
  try {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('corrupt'));
    await expect(ensureLark(root, new AbortController().signal, fetcher)).rejects.toThrow();
    expect(await readdir(join(root, 'lark-cli'))).toEqual([]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

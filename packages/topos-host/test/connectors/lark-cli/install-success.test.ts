import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { c } from 'tar';
import { afterEach, expect, it, vi } from 'vitest';
import { ensureLark, installedLark } from '@/connectors/lark-cli/install.js';
const state = vi.hoisted(() => ({
  release: { name: 'lark.zip', binary: 'lark', url: 'http://127.0.0.1/release', checksum: '' },
  run: vi.fn(),
}));
vi.mock('@/connectors/lark-cli/release.js', () => ({
  LARK_VERSION: 'test',
  larkRelease: () => state.release,
}));
vi.mock('@/connectors/lark-cli/process.js', () => ({ runLark: state.run }));
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  vi.clearAllMocks();
});
async function fixture(zip = true) {
  const root = await mkdtemp(join(tmpdir(), 'lark-test-'));
  roots.push(root);
  state.run.mockReset().mockResolvedValue('lark-cli version test');
  let archive: Uint8Array;
  if (zip) {
    archive = zipSync({ lark: Buffer.from('binary'), extra: Buffer.from('ignored') });
  } else {
    await writeFile(join(root, 'lark'), 'binary');
    await c({ gzip: true, cwd: root, file: join(root, 'release.tgz') }, ['lark']);
    archive = await readFile(join(root, 'release.tgz'));
  }
  state.release.name = zip ? 'lark.zip' : 'lark.tar.gz';
  state.release.checksum = createHash('sha256').update(archive).digest('hex');
  const fetcher = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => new Response(Buffer.from(archive)));
  return { root, fetcher, signal: new AbortController().signal };
}
it.each([true, false])('校验并安装发行包后复用本地组件（ZIP=%s）', async (zip) => {
  const { root, fetcher, signal } = await fixture(zip);
  const binary = await ensureLark(root, signal, fetcher);
  expect(await readFile(binary, 'utf8')).toBe('binary');
  expect(await readdir(join(root, 'lark-cli', 'test'))).toEqual(['lark']);
  expect(await ensureLark(root, signal, fetcher)).toBe(binary);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('旧组件校验失败后原子替换，清除备份并让并发安装复用结果', async () => {
  const { root, fetcher, signal } = await fixture();
  const binary = installedLark(root);
  await mkdir(join(root, 'lark-cli', 'test'), { recursive: true });
  await writeFile(binary, 'old');
  state.run.mockResolvedValueOnce('old version');
  const result = await Promise.all([
    ensureLark(root, signal, fetcher),
    ensureLark(root, signal, fetcher),
  ]);
  expect(result).toEqual([binary, binary]);
  expect(await readFile(binary, 'utf8')).toBe('binary');
  expect(await readdir(join(root, 'lark-cli'))).toEqual(['test']);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('下载失败不留下安装目录', async () => {
  const { root, signal } = await fixture();
  await expect(
    ensureLark(
      root,
      signal,
      vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 })),
    ),
  ).rejects.toThrow();
  expect(await readdir(join(root, 'lark-cli'))).toEqual([]);
});
it('校验和正确但缺少可执行文件的 ZIP 仍拒绝安装', async () => {
  const { root, signal } = await fixture();
  const archive = zipSync({ unexpected: Buffer.from('data') });
  state.release.checksum = createHash('sha256').update(archive).digest('hex');
  await expect(
    ensureLark(
      root,
      signal,
      vi.fn<typeof fetch>().mockResolvedValue(new Response(Buffer.from(archive))),
    ),
  ).rejects.toThrow();
  expect(await readdir(join(root, 'lark-cli'))).toEqual([]);
});

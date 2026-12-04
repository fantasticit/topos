import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createReleaseUpdateService } from '@/updates/service.js';
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});
async function fixture(
  mode:
    | 'valid'
    | 'checksum'
    | 'rate'
    | 'rate429'
    | 'private'
    | 'forbidden'
    | 'network'
    | 'current'
    | 'no-asset'
    | 'missing-checksums' = 'valid',
) {
  const directory = await mkdtemp(join(tmpdir(), 'topos-update-'));
  directories.push(directory);
  const bytes = Buffer.from('真实下载内容');
  const name = 'Topos-1.2.0-macos-arm64.dmg';
  const base = 'https://github.com/a/b/releases/download/v1.2.0/';
  const requests: string[] = [];
  const service = createReleaseUpdateService({
    repositoryUrl: 'https://github.com/a/b',
    version: mode === 'current' ? '1.2.0' : '1.0.0',
    platform: 'darwin',
    arch: 'arm64',
    downloadDirectory: directory,
    fetch: async (url) => {
      requests.push(url);
      if (mode === 'network') {
        throw new Error('连接不可用');
      }
      if (mode === 'rate' || mode === 'rate429') {
        return new Response('', {
          status: mode === 'rate' ? 403 : 429,
          headers: { 'x-ratelimit-remaining': '0' },
        });
      }
      if (mode === 'private' || mode === 'forbidden') {
        return new Response('', { status: mode === 'private' ? 404 : 403 });
      }
      if (url.includes('api.github.com')) {
        return Response.json([
          {
            tag_name: 'v1.2.0',
            draft: false,
            prerelease: false,
            body: '更新内容',
            assets: [
              ...(mode === 'no-asset'
                ? []
                : [{ name, size: bytes.length, browser_download_url: `${base}${name}` }]),
              ...(mode === 'missing-checksums'
                ? []
                : [
                    {
                      name: 'SHA256SUMS.txt',
                      size: 100,
                      browser_download_url: `${base}SHA256SUMS.txt`,
                    },
                  ]),
            ],
          },
        ]);
      }
      if (url.endsWith('SHA256SUMS.txt')) {
        return new Response(
          `${mode === 'checksum' ? '0'.repeat(64) : createHash('sha256').update(bytes).digest('hex')}  ${name}\n`,
        );
      }
      return new Response(bytes);
    },
  });
  return { service, directory, requests, bytes };
}
describe('在线更新真实下载与恢复', () => {
  it('检查去重，下载只在候选就绪后发生，校验后才公开文件', async () => {
    const { service, directory, requests, bytes } = await fixture();
    expect(service.read().phase).toBe('idle');
    expect(service.download().phase).toBe('idle');
    expect(service.check(false).phase).toBe('checking');
    service.check(false);
    expect((await service.settled()).phase).toBe('available');
    expect(requests).toHaveLength(1);
    expect(await readdir(directory)).toEqual([]);
    expect(service.download().phase).toBe('downloading');
    service.download();
    const ready = await service.settled();
    expect(ready.phase).toBe('ready');
    expect(await readFile(ready.path!)).toEqual(bytes);
    expect(ready.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
    expect(ready.received).toBe(bytes.length);
    expect(requests).toHaveLength(3);
    expect(await readdir(directory)).toHaveLength(1);
  });
  it('摘要不匹配丢弃全部临时文件，重新检查可以恢复', async () => {
    const { service, directory } = await fixture('checksum');
    service.check(false);
    await service.settled();
    service.download();
    expect((await service.settled()).phase).toBe('failed');
    expect(service.read().path).toBeUndefined();
    expect(await readdir(directory)).toEqual([]);
    service.check(false);
    expect((await service.settled()).phase).toBe('available');
  });
  it.each(['current', 'no-asset', 'missing-checksums'] as const)(
    '无可安装版本时不下载：%s',
    async (mode) => {
      const { service, directory, requests } = await fixture(mode);
      service.check(false);
      const checked = await service.settled();
      expect(checked.phase).toBe(mode === 'current' ? 'current' : 'failed');
      expect(service.download().phase).toBe(checked.phase);
      expect(requests).toHaveLength(1);
      expect(await readdir(directory)).toEqual([]);
    },
  );
  it.each(['rate', 'rate429', 'network'] as const)(
    '检查失败不产生安装候选或文件：%s',
    async (mode) => {
      const { service, directory } = await fixture(mode);
      service.check(false);
      const failed = await service.settled();
      expect(failed.phase).toBe('failed');
      expect(failed.error).toBeDefined();
      expect(failed.candidate).toBeUndefined();
      expect(await readdir(directory)).toEqual([]);
    },
  );
});

it.each([
  ['private', 'source-unavailable'],
  ['forbidden', 'source-unavailable'],
  ['rate', 'rate-limit'],
  ['rate429', 'rate-limit'],
  ['network', 'network'],
  ['no-asset', 'no-platform-asset'],
] as const)('失败分类可供界面选择恢复动作：%s', async (mode, code) => {
  const { service } = await fixture(mode);
  service.check(false);
  const state = await service.settled();
  expect(state.errorCode).toBe(code);
  expect(state.releasePage).toBe('https://github.com/a/b/releases');
});
it('重复检查保留下载，安装失效后显式复查重新取得候选', async () => {
  const { service, requests } = await fixture();
  service.check(false);
  await service.settled();
  service.download();
  const ready = await service.settled();
  expect(service.check(false)).toEqual(ready);
  expect(requests).toHaveLength(3);
  service.check(false, false, true);
  const retry = await service.settled();
  expect(retry.phase).toBe('available');
  expect(retry.path).toBeUndefined();
  expect(requests).toHaveLength(4);
});

it('独立公开发行仓库接管检查和发布页，源码地址保持独立', async () => {
  const requests: string[] = [];
  const service = createReleaseUpdateService({
    repositoryUrl: 'https://github.com/a/source',
    releaseRepository: 'https://github.com/a/public',
    version: '1.0.0',
    platform: 'darwin',
    arch: 'arm64',
    downloadDirectory: '/tmp',
    fetch: async (url) => {
      requests.push(url);
      return new Response('', { status: 404 });
    },
  });
  service.check(false);
  const state = await service.settled();
  expect(requests).toEqual(['https://api.github.com/repos/a/public/releases/latest']);
  expect(state.releasePage).toBe('https://github.com/a/public/releases');
});

it('服务保留分类错误的原因，不被文件系统错误分支覆盖', async () => {
  const { releaseResponse } = await import('@/updates/download.js');
  const reason = await releaseResponse(
    async () => new Response('', { status: 404 }),
    'https://github.com/a/b',
  ).catch((error: unknown) => error);
  const { service } = await fixture('private');
  service.check(false);
  const state = await service.settled();
  // 验证错误跨服务边界原样传递，不绑定任何具体文案。
  expect(state.error).toBe((reason as Error).message);
});

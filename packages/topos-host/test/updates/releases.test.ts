import { describe, expect, it } from 'vitest';
import { compareVersions, selectRelease, checksumFor } from '@/updates/releases.js';
const asset = (name: string) => ({
  name,
  size: 3,
  browser_download_url: `https://github.com/a/b/releases/download/v1/${name}`,
});
const release = (tag_name: string, extra = {}) => ({
  tag_name,
  body: '变更记录',
  draft: false,
  prerelease: false,
  assets: [asset('Topos-1.2.0-macos-arm64.dmg'), asset('SHA256SUMS.txt')],
  ...extra,
});
describe('发行版本与资产选择', () => {
  it('比较数值版本、预发布及元数据，不按字符串排序', () => {
    expect(compareVersions('v1.10.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0.0-beta.10', '1.0.0-beta.2')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0-rc.1')).toBe(1);
    expect(compareVersions('1.0.0+x', '1.0.0+y')).toBe(0);
    expect(() => compareVersions('1.0', '1.0.0')).toThrow();
  });
  it('忽略草稿和默认预发布，选择最高且匹配平台的版本', () => {
    const rows = [
      release('1.2.0'),
      release('2.0.0', { draft: true }),
      release('1.3.0-beta.1', { prerelease: true }),
    ];
    expect(selectRelease(rows, 'darwin', 'arm64', false)?.version).toBe('1.2.0');
    expect(selectRelease(rows, 'darwin', 'arm64', true)?.version).toBe('1.3.0-beta.1');
  });
  it('保留新版但显式报告缺少平台包或校验清单', () => {
    expect(selectRelease([release('1.2.0')], 'win32', 'x64', false)?.asset).toBeUndefined();
    expect(
      selectRelease([release('1.2.0', { assets: [] })], 'darwin', 'arm64', false)?.checksums,
    ).toBeUndefined();
    expect(selectRelease([release('garbage')], 'darwin', 'arm64', false)).toBeUndefined();
  });
  it('免安装目录优先选择 ZIP，安装版优先选择安装程序', () => {
    const installer = 'Topos-1.2.0-windows-x64.exe';
    const portable = 'Topos-1.2.0-windows-x64-portable.zip';
    const assets = [asset(installer), asset(portable), asset('SHA256SUMS.txt')];
    const rows = [release('1.2.0', { assets })];
    expect(selectRelease(rows, 'win32', 'x64', false, true)?.asset?.name).toBe(portable);
    expect(selectRelease(rows, 'win32', 'x64', false)?.asset?.name).toBe(installer);
    assets.reverse();
    expect(selectRelease(rows, 'win32', 'x64', false)?.asset?.name).toBe(installer);
  });
  it('只接受精确文件名的完整 SHA256，不匹配前缀', () => {
    const hash = 'a'.repeat(64);
    expect(checksumFor(`${hash}  app.dmg\n`, 'app.dmg')).toBe(hash);
    expect(checksumFor(`${hash} *app.dmg\n`, 'app.dmg')).toBe(hash);
    expect(() => checksumFor(`${hash}  app.dmg.old`, 'app.dmg')).toThrow();
    expect(() => checksumFor('bad  app.dmg', 'app.dmg')).toThrow();
  });
});

it('非法下载地址归类为发行数据错误，不泄露 URL 解析异常', () => {
  try {
    selectRelease(
      [release('1.2.0', { assets: [{ ...asset('app.dmg'), browser_download_url: 'invalid' }] })],
      'darwin',
      'arm64',
      false,
    );
    expect.fail('非法地址必须被拒绝');
  } catch (error) {
    expect(error).toHaveProperty('code', 'invalid-response');
  }
});

it('发布候选只传递真实有效的发布时间，旧发行缺失日期仍可读取', () => {
  const published_at = '2026-11-30T10:00:00Z';
  expect(
    selectRelease([release('1.2.0', { published_at })], 'darwin', 'arm64', false)?.publishedAt,
  ).toBe(Date.parse(published_at));
  for (const date of [undefined, null, 'invalid']) {
    expect(
      selectRelease([release('1.2.0', { published_at: date })], 'darwin', 'arm64', false)
        ?.publishedAt,
    ).toBeUndefined();
  }
});

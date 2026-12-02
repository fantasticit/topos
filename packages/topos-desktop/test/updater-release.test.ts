import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { updaterConfig, updaterPlatform, releaseManifest } from '@/scripts/updater-release.mjs';
describe('签名更新发行配置', () => {
  it('未配置私钥保留普通包，有私钥缺公钥则阻断构建', () => {
    expect(updaterConfig('https://github.com/a/b', '', false).bundle.createUpdaterArtifacts).toBe(
      false,
    );
    expect(() => updaterConfig('https://github.com/a/b', '', true)).toThrow();
    const config = updaterConfig('https://github.com/a/b', 'public-key', true);
    expect(config.bundle.createUpdaterArtifacts).toBe(true);
    expect(config.plugins.updater.pubkey).toBe('public-key');
    expect(config.plugins.updater.endpoints).toHaveLength(1);
    expect(JSON.stringify(config)).not.toContain('PRIVATE');
  });
  it('将发行平台映射为 Tauri 平台键，聚合签名而非普通包', () => {
    expect(updaterPlatform('macos-arm64')).toBe('darwin-aarch64');
    expect(updaterPlatform('windows-x64')).toBe('windows-x86_64');
    const platforms = {
      'darwin-aarch64': {
        signature: 'signature',
        url: 'https://github.com/a/b/releases/download/v1/app.tar.gz',
      },
    };
    expect(releaseManifest('1.0.0', platforms).platforms).toEqual(platforms);
    expect(() => releaseManifest('1.0.0', {})).toThrow();
  });
});

it('发布脚本真实聚合签名清单与安装包摘要', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'topos-updater-release-'));
  try {
    const name = 'Topos-1.0.0-macos-arm64.dmg';
    const bytes = Buffer.from('安装包字节');
    const platform = {
      'darwin-aarch64': {
        signature: '签名夹具',
        url: 'https://github.com/a/b/releases/download/v1.0.0/app.tar.gz',
      },
    };
    await writeFile(join(directory, name), bytes);
    await writeFile(join(directory, 'updater-macos-arm64.json'), JSON.stringify(platform));
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL('../scripts/updater-release.mjs', import.meta.url)),
        'manifest',
        directory,
      ],
      { env: { ...process.env, RELEASE_VERSION: '1.0.0' } },
    );
    const manifest = JSON.parse(await readFile(join(directory, 'latest.json'), 'utf8'));
    expect(manifest.platforms).toEqual(platform);
    const sums = await readFile(join(directory, 'SHA256SUMS.txt'), 'utf8');
    expect(sums.split('  ')[0]).toBe(createHash('sha256').update(bytes).digest('hex'));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it('独立签名端点可以与源码仓库分离', () => {
  const endpoint = 'https://127.0.0.1/latest.json';
  expect(
    updaterConfig('https://github.com/a/source', 'public-key', true, endpoint).plugins.updater
      .endpoints,
  ).toEqual([endpoint]);
});

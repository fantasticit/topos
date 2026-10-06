import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const PACKAGES_ROOT = path.join(WORKSPACE_ROOT, 'packages');
const DESKTOP_ROOT = path.join(PACKAGES_ROOT, 'topos-desktop');
const IGNORED_DIRECTORIES = new Set([
  'binaries',
  'coverage',
  'dist',
  'node_modules',
  'plugin-catalog',
  'sidecar',
  'target',
]);
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface OwnershipLeak {
  readonly file: string;
  readonly source: 'path' | 'symlink' | 'text';
  readonly token: string;
}

interface ScannedEntry {
  readonly file: string;
  readonly readableFile: boolean;
  readonly symlinkTarget?: string;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

function sidecarAssetOptOutOwners(packagesRoot: string): readonly string[] {
  return readdirSync(packagesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const manifestFile = path.join(packagesRoot, entry.name, 'package.json');
      if (!existsSync(manifestFile)) {
        return [];
      }
      const manifest = recordOf(JSON.parse(readFileSync(manifestFile, 'utf8')));
      if (recordOf(manifest.topos).sidecarAssets !== false) {
        return [];
      }
      if (typeof manifest.name !== 'string' || manifest.name === '') {
        throw new Error(`${manifestFile} 声明了 sidecarAssets opt-out，却没有有效包名。`);
      }
      return [manifest.name];
    })
    .sort();
}

function entriesIn(root: string): readonly ScannedEntry[] {
  return readdirSync(root, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return IGNORED_DIRECTORIES.has(entry.name) ? [] : entriesIn(target);
      }
      return [
        {
          file: target,
          readableFile: entry.isFile(),
          ...(entry.isSymbolicLink() ? { symlinkTarget: readlinkSync(target) } : {}),
        },
      ];
    });
}

function ownerTokens(packageNames: readonly string[]): readonly string[] {
  const tokens = new Set<string>();
  for (const packageName of packageNames) {
    tokens.add(packageName);
    const scoped = /^@([^/]+)\/(.+)$/u.exec(packageName);
    tokens.add(scoped === null ? packageName : `${scoped[1]}-${scoped[2]}`);
  }
  return [...tokens];
}

function containsToken(text: string, token: string): boolean {
  let offset = text.indexOf(token);
  while (offset >= 0) {
    const before = offset === 0 ? '' : (text.at(offset - 1) ?? '');
    const after = text.at(offset + token.length) ?? '';
    if (!/[a-z0-9._@-]/iu.test(before) && !/[a-z0-9._@-]/iu.test(after)) {
      return true;
    }
    offset = text.indexOf(token, offset + token.length);
  }
  return false;
}

function textOf(file: string, tokens: readonly string[]): string | undefined {
  const bytes = readFileSync(file);
  if (bytes.includes(0)) {
    if (tokens.some((token) => containsToken(bytes.toString('latin1'), token))) {
      throw new Error(`${file} 同时含 owner 候选与 NUL，不得把整份文件当作免检二进制。`);
    }
    return undefined;
  }
  return UTF8_DECODER.decode(bytes);
}

function ownershipLeaksIn(root: string, packageNames: readonly string[]): readonly OwnershipLeak[] {
  const tokens = ownerTokens(packageNames);
  return entriesIn(root).flatMap(({ file, readableFile, symlinkTarget }) => {
    const relative = path.relative(root, file).replaceAll('\\', '/');
    const pathLeaks = tokens
      .filter((token) => containsToken(relative, token))
      .map((token) => ({ file: relative, source: 'path' as const, token }));
    const symlinkLeaks = tokens
      .filter((token) => containsToken(symlinkTarget ?? '', token))
      .map((token) => ({ file: relative, source: 'symlink' as const, token }));
    const text = readableFile ? textOf(file, tokens) : undefined;
    const textLeaks = tokens
      .filter((token) => text !== undefined && containsToken(text, token))
      .map((token) => ({ file: relative, source: 'text' as const, token }));
    return [...pathLeaks, ...symlinkLeaks, ...textLeaks];
  });
}

describe('sidecar 资产策略不把插件身份写回 Desktop', () => {
  it('Desktop 整棵源码树不保存任何 sidecarAssets opt-out owner 的包名或目录名', () => {
    const owners = sidecarAssetOptOutOwners(PACKAGES_ROOT);

    expect(owners.length).toBeGreaterThan(0);
    expect(ownershipLeaksIn(DESKTOP_ROOT, owners)).toEqual([]);
  });

  it('候选从真实包清单动态筛选，只收 sidecarAssets 明确为 false 的包', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-sidecar-assets-owners-'));
    try {
      for (const [directory, name, sidecarAssets] of [
        ['owner-a', '@fixture/owner-a', false],
        ['owner-b', '@fixture/owner-b', true],
      ] as const) {
        const packageRoot = path.join(root, directory);
        mkdirSync(packageRoot);
        writeFileSync(
          path.join(packageRoot, 'package.json'),
          JSON.stringify({ name, topos: { sidecarAssets } }),
          'utf8',
        );
      }

      expect(sidecarAssetOptOutOwners(root)).toEqual(['@fixture/owner-a']);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('精确识别包名、目录名和 symlink 目标，且不跟随 symlink', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-sidecar-assets-leaks-'));
    try {
      writeFileSync(path.join(root, 'package-name.txt'), '@fixture/owner-a/subpath', 'utf8');
      writeFileSync(
        path.join(root, 'boundary.txt'),
        '@fixture/owner-a-fork @fixture/owner-a',
        'utf8',
      );
      writeFileSync(path.join(root, 'fixture-owner-ab.txt'), 'neutral', 'utf8');
      symlinkSync('../fixture-owner-a/assets', path.join(root, 'neutral-link'));
      symlinkSync('missing-target', path.join(root, 'fixture-owner-a'));

      expect(ownershipLeaksIn(root, ['@fixture/owner-a'])).toEqual([
        { file: 'boundary.txt', source: 'text', token: '@fixture/owner-a' },
        { file: 'fixture-owner-a', source: 'path', token: 'fixture-owner-a' },
        { file: 'neutral-link', source: 'symlink', token: 'fixture-owner-a' },
        { file: 'package-name.txt', source: 'text', token: '@fixture/owner-a' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('合法 replacement character 后的 owner 仍被识别，非法 UTF-8 则令审计失败', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-sidecar-assets-encoding-'));
    try {
      writeFileSync(path.join(root, 'replacement.txt'), '\uFFFD @fixture/owner-a', 'utf8');
      expect(ownershipLeaksIn(root, ['@fixture/owner-a'])).toEqual([
        { file: 'replacement.txt', source: 'text', token: '@fixture/owner-a' },
      ]);

      writeFileSync(
        path.join(root, 'invalid.bin'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('@fixture/owner-a')]),
      );
      expect(() => ownershipLeaksIn(root, ['@fixture/owner-a'])).toThrow();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('NUL 不得把含 owner 的文本伪装成免检二进制', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-sidecar-assets-nul-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.ts'),
        Buffer.concat([Buffer.from('@fixture/owner-a'), Buffer.from([0])]),
      );

      expect(() => ownershipLeaksIn(root, ['@fixture/owner-a'])).toThrow(/NUL/u);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('点号、下划线与连字符扩展的近似 owner 不会被误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-sidecar-assets-boundary-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.txt'),
        '@fixture/owner-a.fork\n@fixture/owner-a_fork\n@fixture/owner-a-fork\n' +
          'fixture-owner-a.fork\nfixture-owner-a_fork\nfixture-owner-a-fork\n',
        'utf8',
      );

      expect(ownershipLeaksIn(root, ['@fixture/owner-a'])).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('空候选不能靠扫描器静默制造通过', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-sidecar-assets-empty-'));
    try {
      expect(sidecarAssetOptOutOwners(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

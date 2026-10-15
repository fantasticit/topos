import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const DESKTOP_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-desktop');
const IGNORED_DIRECTORIES = new Set([
  '.vite',
  'binaries',
  'coverage',
  'dist',
  'gen',
  'node_modules',
  'plugin-catalog',
  'sidecar',
  'target',
]);
const MEMORY_OWNER_PATTERN =
  /@topos\/plugin-memory(?![a-z0-9-])|topos-plugin-memory(?![a-z0-9-])/gu;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface ScannedEntry {
  readonly file: string;
  readonly readableFile: boolean;
}

interface OwnershipLeak {
  readonly file: string;
  readonly line: number;
  readonly source: 'path' | 'text';
  readonly token: string;
}

function entriesIn(root: string): readonly ScannedEntry[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const directory = { file: target, readableFile: false };
      return IGNORED_DIRECTORIES.has(entry.name) ? [directory] : [directory, ...entriesIn(target)];
    }
    return [{ file: target, readableFile: entry.isFile() }];
  });
}

function normalizedPath(root: string, file: string): string {
  return path.relative(root, file).replaceAll('\\', '/');
}

function decodedTextOf(file: string): string | undefined {
  const bytes = readFileSync(file);
  if (bytes.includes(0)) {
    return undefined;
  }
  try {
    return UTF8_DECODER.decode(bytes);
  } catch {
    return undefined;
  }
}

function ownershipLeaksIn(root: string): readonly OwnershipLeak[] {
  return entriesIn(root).flatMap(({ file, readableFile }) => {
    const relative = normalizedPath(root, file);
    const pathLeaks = [...relative.matchAll(MEMORY_OWNER_PATTERN)].map((match) => ({
      file: relative,
      line: 0,
      source: 'path' as const,
      token: match[0],
    }));
    const text = readableFile ? decodedTextOf(file) : undefined;
    const textLeaks =
      text === undefined
        ? []
        : text.split('\n').flatMap((line, index) =>
            [...line.matchAll(MEMORY_OWNER_PATTERN)].map((match) => ({
              file: relative,
              line: index + 1,
              source: 'text' as const,
              token: match[0],
            })),
          );
    return [...pathLeaks, ...textLeaks];
  });
}

describe('Memory owner 身份不侵入 Desktop 包', () => {
  it('Desktop 整棵源码树不保存 Memory 包名或目录名', () => {
    expect(ownershipLeaksIn(DESKTOP_ROOT)).toEqual([]);
  });

  it('精确识别包名、目录名、子路径与合法 replacement character', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-positive-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.txt'),
        [
          '@topos/plugin-memory',
          '@topos/plugin-memory/node',
          'topos-plugin-memory',
          '\uFFFD @topos/plugin-memory',
        ].join('\n'),
        'utf8',
      );

      expect(
        ownershipLeaksIn(root).map(({ line, source, token }) => ({ line, source, token })),
      ).toEqual([
        { line: 1, source: 'text', token: '@topos/plugin-memory' },
        { line: 2, source: 'text', token: '@topos/plugin-memory' },
        { line: 3, source: 'text', token: 'topos-plugin-memory' },
        { line: 4, source: 'text', token: '@topos/plugin-memory' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('memory-bank、memory-fork 与 memoryx 不会被误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-boundary-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.txt'),
        '@topos/plugin-memory-bank\n@topos/plugin-memory-fork\n@topos/plugin-memoryx\ntopos-plugin-memory-bank\n',
        'utf8',
      );

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('只忽略精确生成目录，distance 仍被扫描', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-ignore-'));
    try {
      for (const directory of IGNORED_DIRECTORIES) {
        const ignored = path.join(root, directory);
        mkdirSync(ignored);
        writeFileSync(path.join(ignored, 'fixture.txt'), '@topos/plugin-memory\n', 'utf8');
      }
      const distance = path.join(root, 'distance');
      mkdirSync(distance);
      writeFileSync(path.join(distance, 'fixture.txt'), '@topos/plugin-memory\n', 'utf8');

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'text', token: '@topos/plugin-memory' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('跳过含 NUL 或非法 UTF-8 的正文', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-binary-'));
    try {
      writeFileSync(
        path.join(root, 'nul.bin'),
        Buffer.concat([Buffer.from('@topos/plugin-memory', 'utf8'), Buffer.from([0])]),
      );
      writeFileSync(
        path.join(root, 'invalid.bin'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('@topos/plugin-memory', 'utf8')]),
      );

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('owner symlink 名称会命中路径审计', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-symlink-path-'));
    try {
      writeFileSync(path.join(root, 'neutral.txt'), 'neutral\n', 'utf8');
      symlinkSync('neutral.txt', path.join(root, 'topos-plugin-memory'));

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'path', token: 'topos-plugin-memory' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('中性 symlink 不跟随读取 owner 正文', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-symlink-neutral-'));
    try {
      const ignored = path.join(root, 'dist');
      mkdirSync(ignored);
      writeFileSync(path.join(ignored, 'owner.txt'), '@topos/plugin-memory\n', 'utf8');
      symlinkSync('dist/owner.txt', path.join(root, 'neutral-link'));

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

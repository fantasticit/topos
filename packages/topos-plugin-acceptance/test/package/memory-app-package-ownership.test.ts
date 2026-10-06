import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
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
const APP_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-app');
const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules']);
const MEMORY_OWNER_PATTERN =
  /@topos\/plugin-memory(?![a-z0-9._-])|topos-plugin-memory(?![a-z0-9._-])/gu;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface OwnershipLeak {
  readonly file: string;
  readonly line: number;
  readonly source: 'path' | 'symlink' | 'text';
  readonly token: string;
}

function normalizedRelativePath(root: string, target: string): string {
  return path.relative(root, target).replaceAll('\\', '/');
}

function scannableEntriesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return IGNORED_DIRECTORIES.has(entry.name) ? [] : scannableEntriesIn(target);
      }
      return entry.isFile() || entry.isSymbolicLink() ? [target] : [];
    });
}

function textOf(file: string): string | undefined {
  const bytes = lstatSync(file).isSymbolicLink()
    ? readlinkSync(file, { encoding: 'buffer' })
    : readFileSync(file);
  if (bytes.includes(0)) {
    if ([...bytes.toString('latin1').matchAll(MEMORY_OWNER_PATTERN)].length > 0) {
      throw new Error(`${file} 同时含 owner 候选与 NUL，不得把整份文件当作免检二进制。`);
    }
    return undefined;
  }
  return UTF8_DECODER.decode(bytes);
}

function matchesIn(
  file: string,
  text: string,
  source: OwnershipLeak['source'],
): readonly OwnershipLeak[] {
  return text.split('\n').flatMap((line, index) =>
    [...line.matchAll(MEMORY_OWNER_PATTERN)].map((match) => ({
      file,
      line: source === 'text' ? index + 1 : 0,
      source,
      token: match[0],
    })),
  );
}

function ownershipLeaksIn(root: string): readonly OwnershipLeak[] {
  return scannableEntriesIn(root).flatMap((file) => {
    const relative = normalizedRelativePath(root, file);
    const pathLeaks = matchesIn(relative, relative, 'path');
    const text = textOf(file);
    if (text === undefined) {
      return pathLeaks;
    }
    const source = lstatSync(file).isSymbolicLink() ? 'symlink' : 'text';
    return [...pathLeaks, ...matchesIn(relative, text, source)];
  });
}

describe('Memory owner 包身份不侵入 App', () => {
  it('App 整棵包目录不保存 Memory 的包名或目录名', () => {
    expect(ownershipLeaksIn(APP_ROOT)).toEqual([]);
  });

  it('识别精确包名、子路径、目录名与合法 replacement character 后的 owner', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-positive-'));
    try {
      const ownerDirectory = path.join(root, 'topos-plugin-memory');
      mkdirSync(ownerDirectory);
      writeFileSync(
        path.join(ownerDirectory, 'fixture.txt'),
        '@topos/plugin-memory\n@topos/plugin-memory/browser\n\uFFFD @topos/plugin-memory\n',
        'utf8',
      );

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'path', token: 'topos-plugin-memory' },
        { source: 'text', token: '@topos/plugin-memory' },
        { source: 'text', token: '@topos/plugin-memory' },
        { source: 'text', token: '@topos/plugin-memory' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('连字符、点号与下划线扩展的近似包名和目录名不会被误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-negative-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.txt'),
        '@topos/plugin-memory-store\n@topos/plugin-memory.store\n@topos/plugin-memory_store\n' +
          'topos-plugin-memory-store\ntopos-plugin-memory.store\ntopos-plugin-memory_store\n',
        'utf8',
      );

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('非法 UTF-8 与 NUL 都会令审计失败', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-encoding-'));
    try {
      writeFileSync(
        path.join(root, 'nul.bin'),
        Buffer.concat([Buffer.from('@topos/plugin-memory', 'utf8'), Buffer.from([0])]),
      );
      expect(() => ownershipLeaksIn(root)).toThrow(/NUL/u);

      rmSync(path.join(root, 'nul.bin'));

      writeFileSync(
        path.join(root, 'invalid.bin'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('@topos/plugin-memory', 'utf8')]),
      );
      expect(() => ownershipLeaksIn(root)).toThrow();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('symlink 名称与保存的目标字符串都会受审计', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-memory-symlink-owner-'));
    try {
      symlinkSync('../../topos-plugin-memory', path.join(root, 'neutral-link'));
      symlinkSync('neutral-target', path.join(root, 'topos-plugin-memory'));

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'symlink', token: 'topos-plugin-memory' },
        { source: 'path', token: 'topos-plugin-memory' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('中性 symlink 不跟随读取目标文件正文', () => {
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

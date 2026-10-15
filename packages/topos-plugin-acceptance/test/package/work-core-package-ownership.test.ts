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
const CORE_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-core');
const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules']);
const WORK_OWNER_PATTERN = /@topos\/plugin-work(?![a-z0-9._-])|topos-plugin-work(?![a-z0-9._-])/gu;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface OwnershipLeak {
  readonly file: string;
  readonly line: number;
  readonly source: 'path' | 'symlink' | 'text';
  readonly token: string;
}

interface ScannableEntry {
  readonly file: string;
  readonly readableFile: boolean;
  readonly symlink: boolean;
}

function normalizedRelativePath(root: string, target: string): string {
  return path.relative(root, target).replaceAll('\\', '/');
}

function scannableEntriesIn(root: string): readonly ScannableEntry[] {
  return readdirSync(root, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return IGNORED_DIRECTORIES.has(entry.name)
          ? []
          : [{ file: target, readableFile: false, symlink: false }, ...scannableEntriesIn(target)];
      }
      return entry.isFile() || entry.isSymbolicLink()
        ? [{ file: target, readableFile: entry.isFile(), symlink: entry.isSymbolicLink() }]
        : [];
    });
}

function textOf(file: string): string | undefined {
  const bytes = lstatSync(file).isSymbolicLink()
    ? readlinkSync(file, { encoding: 'buffer' })
    : readFileSync(file);
  if (bytes.includes(0)) {
    if ([...bytes.toString('latin1').matchAll(WORK_OWNER_PATTERN)].length > 0) {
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
    [...line.matchAll(WORK_OWNER_PATTERN)].map((match) => ({
      file,
      line: source === 'text' ? index + 1 : 0,
      source,
      token: match[0],
    })),
  );
}

function ownershipLeaksIn(root: string): readonly OwnershipLeak[] {
  return scannableEntriesIn(root).flatMap(({ file, readableFile, symlink }) => {
    const relative = normalizedRelativePath(root, file);
    const pathLeaks = matchesIn(relative, relative, 'path');
    const text = readableFile || symlink ? textOf(file) : undefined;
    if (text === undefined) {
      return pathLeaks;
    }
    const source = symlink ? 'symlink' : 'text';
    return [...pathLeaks, ...matchesIn(relative, text, source)];
  });
}

describe('Work owner 包身份不侵入 Core', () => {
  it('Core 整棵包目录不保存 Work 的包名或目录名', () => {
    expect(ownershipLeaksIn(CORE_ROOT)).toEqual([]);
  });

  it('识别精确包名、子路径、目录名与合法 replacement character 后的 owner', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-positive-'));
    try {
      const ownerDirectory = path.join(root, 'topos-plugin-work');
      mkdirSync(ownerDirectory);
      writeFileSync(
        path.join(ownerDirectory, 'fixture.txt'),
        '@topos/plugin-work\n@topos/plugin-work/browser\n\uFFFD @topos/plugin-work\n',
        'utf8',
      );

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'path', token: 'topos-plugin-work' },
        { source: 'path', token: 'topos-plugin-work' },
        { source: 'text', token: '@topos/plugin-work' },
        { source: 'text', token: '@topos/plugin-work' },
        { source: 'text', token: '@topos/plugin-work' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('workflow 与连字符、点号、下划线右侧扩展名称不会被误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-negative-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.txt'),
        '@topos/plugin-workflow\n@topos/plugin-work-store\n@topos/plugin-work.store\n' +
          '@topos/plugin-work_store\ntopos-plugin-workflow\ntopos-plugin-work-store\n' +
          'topos-plugin-work.store\ntopos-plugin-work_store\n',
        'utf8',
      );

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('只忽略精确的 coverage、dist 与 node_modules 目录', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-ignore-'));
    try {
      for (const directory of IGNORED_DIRECTORIES) {
        const ignored = path.join(root, directory);
        mkdirSync(ignored);
        writeFileSync(path.join(ignored, 'fixture.txt'), '@topos/plugin-work\n', 'utf8');

        const similarlyNamed = path.join(root, `${directory}-fixture`);
        mkdirSync(similarlyNamed);
        writeFileSync(path.join(similarlyNamed, 'fixture.txt'), '@topos/plugin-work\n', 'utf8');
      }

      expect(ownershipLeaksIn(root)).toHaveLength(IGNORED_DIRECTORIES.size);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('非法 UTF-8 与 NUL 都会令审计失败', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-encoding-'));
    try {
      writeFileSync(
        path.join(root, 'nul.bin'),
        Buffer.concat([Buffer.from('@topos/plugin-work', 'utf8'), Buffer.from([0])]),
      );
      expect(() => ownershipLeaksIn(root)).toThrow(/NUL/u);

      rmSync(path.join(root, 'nul.bin'));

      writeFileSync(
        path.join(root, 'invalid.bin'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('@topos/plugin-work', 'utf8')]),
      );
      expect(() => ownershipLeaksIn(root)).toThrow();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('symlink 名称与保存的目标字符串都会受审计', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-symlink-owner-'));
    try {
      symlinkSync('../../topos-plugin-work', path.join(root, 'neutral-link'));
      symlinkSync('neutral-target', path.join(root, 'topos-plugin-work'));

      expect(ownershipLeaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'symlink', token: 'topos-plugin-work' },
        { source: 'path', token: 'topos-plugin-work' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('中性 symlink 不跟随读取目标文件正文', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-symlink-neutral-'));
    try {
      const ignored = path.join(root, 'dist');
      mkdirSync(ignored);
      writeFileSync(path.join(ignored, 'owner.txt'), '@topos/plugin-work\n', 'utf8');
      symlinkSync('dist/owner.txt', path.join(root, 'neutral-link'));

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

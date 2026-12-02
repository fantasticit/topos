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
const OWNER_PATTERN =
  /@topos\/plugin-local-engines(?![a-z0-9._-])|topos-plugin-local-engines(?![a-z0-9._-])/gu;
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

function entriesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name))
    .flatMap((entry) => {
      const target = path.join(root, entry.name);
      if (entry.isDirectory()) {
        return IGNORED_DIRECTORIES.has(entry.name) ? [] : entriesIn(target);
      }
      return entry.isFile() || entry.isSymbolicLink() ? [target] : [];
    });
}

function symlinkTargetTokens(target: string): readonly string[] {
  return [...target.replaceAll('\\', '/').matchAll(OWNER_PATTERN)].map((match) => match[0]);
}

function leaksIn(root: string): readonly OwnershipLeak[] {
  return entriesIn(root).flatMap((file): readonly OwnershipLeak[] => {
    const relative = normalizedRelativePath(root, file);
    const pathLeaks = [...relative.matchAll(OWNER_PATTERN)].map((match) => ({
      file: relative,
      line: 0,
      source: 'path' as const,
      token: match[0],
    }));
    if (lstatSync(file).isSymbolicLink()) {
      const target = UTF8_DECODER.decode(readlinkSync(file, { encoding: 'buffer' }));
      return [
        ...pathLeaks,
        ...symlinkTargetTokens(target).map((token) => ({
          file: relative,
          line: 0,
          source: 'symlink' as const,
          token,
        })),
      ];
    }
    const bytes = readFileSync(file);
    if (bytes.includes(0)) {
      if ([...bytes.toString('latin1').matchAll(OWNER_PATTERN)].length > 0) {
        throw new Error(`${file} 同时含 owner 候选与 NUL，不得把整份文件当作免检二进制。`);
      }
      return pathLeaks;
    }
    const text = UTF8_DECODER.decode(bytes);
    const textLeaks = text.split('\n').flatMap((line, index) =>
      [...line.matchAll(OWNER_PATTERN)].map((match) => ({
        file: relative,
        line: index + 1,
        source: 'text' as const,
        token: match[0],
      })),
    );
    return [...pathLeaks, ...textLeaks];
  });
}

describe('本机编程助手插件的 owner 身份不侵入 App 包', () => {
  it.each(['@topos/plugin-local-engines', '@topos\\plugin-local-engines'])(
    '链接目标识别两种分隔符：%s',
    (target) => {
      expect(symlinkTargetTokens(target)).toEqual(['@topos/plugin-local-engines']);
    },
  );

  it.each(['@topos/plugin-local-engines-extra', '@topos\\plugin-local-engines_extra'])(
    '链接近似包名不误报：%s',
    (target) => {
      expect(symlinkTargetTokens(target)).toEqual([]);
    },
  );

  it('App 整棵包目录不保存 owner 的包名或目录名', () => {
    expect(leaksIn(APP_ROOT)).toEqual([]);
  });

  it('扫描包子路径、目录名、合法 replacement character 与符号链接目标', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-local-engines-owner-'));
    try {
      const ownerDirectory = path.join(root, 'topos-plugin-local-engines');
      mkdirSync(ownerDirectory);
      writeFileSync(
        path.join(ownerDirectory, 'fixture.txt'),
        '\uFFFD @topos/plugin-local-engines/node\n',
        'utf8',
      );
      symlinkSync('@topos/plugin-local-engines', path.join(root, 'owner-link'));

      expect(leaksIn(root).map(({ source, token }) => ({ source, token }))).toEqual([
        { source: 'symlink', token: '@topos/plugin-local-engines' },
        { source: 'path', token: 'topos-plugin-local-engines' },
        { source: 'text', token: '@topos/plugin-local-engines' },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('非法 UTF-8 不得让扫描器静默放行', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-local-engines-invalid-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.bin'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('@topos/plugin-local-engines')]),
      );

      expect(() => leaksIn(root)).toThrow();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('NUL 不得把含 owner 的文本伪装成免检二进制', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-local-engines-nul-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.ts'),
        Buffer.concat([Buffer.from('@topos/plugin-local-engines'), Buffer.from([0])]),
      );

      expect(() => leaksIn(root)).toThrow(/NUL/u);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('点号、下划线与连字符扩展的近似包名不会被误报', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-local-engines-boundary-'));
    try {
      writeFileSync(
        path.join(root, 'fixture.txt'),
        '@topos/plugin-local-engines.fork\n@topos/plugin-local-engines_fork\n' +
          '@topos/plugin-local-engines-fork\ntopos-plugin-local-engines.fork\n' +
          'topos-plugin-local-engines_fork\ntopos-plugin-local-engines-fork\n',
        'utf8',
      );

      expect(leaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('只忽略精确的生成目录名', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-local-engines-ignore-'));
    try {
      for (const directory of IGNORED_DIRECTORIES) {
        const ignored = path.join(root, directory);
        mkdirSync(ignored);
        writeFileSync(path.join(ignored, 'fixture.txt'), '@topos/plugin-local-engines\n', 'utf8');
      }
      const distribution = path.join(root, 'distribution');
      mkdirSync(distribution);
      writeFileSync(
        path.join(distribution, 'fixture.txt'),
        '@topos/plugin-local-engines\n',
        'utf8',
      );

      expect(leaksIn(root)).toEqual([
        {
          file: 'distribution/fixture.txt',
          line: 1,
          source: 'text',
          token: '@topos/plugin-local-engines',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

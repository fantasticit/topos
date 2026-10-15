import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const WORKSPACE_ROOT = path.resolve(import.meta.dirname, '../../../..');
const APP_ROOT = path.join(WORKSPACE_ROOT, 'packages', 'topos-app');
const IGNORED_DIRECTORIES = new Set(['coverage', 'dist', 'node_modules']);
const WORK_OWNER_PATTERN = /@topos\/plugin-work(?!flow)|topos-plugin-work(?!flow)/gu;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

interface OwnershipLeak {
  readonly file: string;
  readonly line: number;
  readonly source: 'path' | 'text';
  readonly token: string;
}

function filesIn(root: string): readonly string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      return IGNORED_DIRECTORIES.has(entry.name) ? [] : filesIn(target);
    }
    return entry.isFile() ? [target] : [];
  });
}

function normalizedRelativePath(root: string, target: string): string {
  return path.relative(root, target).replaceAll('\\', '/');
}

function textOf(file: string): string | undefined {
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

function pathLeaksIn(root: string, file: string): readonly OwnershipLeak[] {
  const relative = normalizedRelativePath(root, file);
  return [...relative.matchAll(WORK_OWNER_PATTERN)].map((match) => ({
    file: relative,
    line: 0,
    source: 'path',
    token: match[0],
  }));
}

function textLeaksIn(root: string, file: string): readonly OwnershipLeak[] {
  const text = textOf(file);
  if (text === undefined) {
    return [];
  }
  return text.split('\n').flatMap((line, index) =>
    [...line.matchAll(WORK_OWNER_PATTERN)].map((match) => ({
      file: normalizedRelativePath(root, file),
      line: index + 1,
      source: 'text',
      token: match[0],
    })),
  );
}

function ownershipLeaksIn(root: string): readonly OwnershipLeak[] {
  return filesIn(root).flatMap((file) => [...pathLeaksIn(root, file), ...textLeaksIn(root, file)]);
}

describe('Work owner 身份不侵入 App 包', () => {
  /*
   * 过渡窄入口（外部 Agent 任务列表刷新判据经 `@topos/plugin-work/wire`）随 C8-6 删除：那份界面迁进外部 Agent
   * 插件自己的隔离界面，刷新改订本插件的监控主题。App 从此一个字节都不留。
   */
  it('App 整棵包目录不保存 Work 的包名或目录名', () => {
    expect(ownershipLeaksIn(APP_ROOT)).toEqual([]);
  });

  it('目录路径中的 owner 名称也会被报告', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-path-'));
    try {
      const ownerDirectory = path.join(root, 'topos-plugin-work');
      mkdirSync(ownerDirectory);
      writeFileSync(path.join(ownerDirectory, 'neutral.ts'), 'export {};\n', 'utf8');

      expect(ownershipLeaksIn(root)).toEqual([
        {
          file: 'topos-plugin-work/neutral.ts',
          line: 0,
          source: 'path',
          token: 'topos-plugin-work',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('无扩展白名单的安全 UTF-8 文本仍会被扫描', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-text-'));
    try {
      writeFileSync(path.join(root, 'fixture.txt'), '@topos/plugin-work\n', 'utf8');

      expect(ownershipLeaksIn(root)).toEqual([
        {
          file: 'fixture.txt',
          line: 1,
          source: 'text',
          token: '@topos/plugin-work',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('合法 UTF-8 的 replacement character 不会掩盖 owner token', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-replacement-'));
    try {
      writeFileSync(path.join(root, 'fixture.txt'), '\uFFFD @topos/plugin-work\n', 'utf8');

      expect(ownershipLeaksIn(root)).toEqual([
        {
          file: 'fixture.txt',
          line: 1,
          source: 'text',
          token: '@topos/plugin-work',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('只忽略精确目录名', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-boundary-'));
    try {
      for (const directory of IGNORED_DIRECTORIES) {
        const ignored = path.join(root, directory);
        mkdirSync(ignored);
        writeFileSync(path.join(ignored, 'topos-plugin-work.txt'), '@topos/plugin-work\n', 'utf8');
      }
      const distribution = path.join(root, 'distribution');
      mkdirSync(distribution);
      writeFileSync(path.join(distribution, 'fixture.txt'), '@topos/plugin-work\n', 'utf8');

      expect(ownershipLeaksIn(root)).toEqual([
        {
          file: 'distribution/fixture.txt',
          line: 1,
          source: 'text',
          token: '@topos/plugin-work',
        },
      ]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it('跳过含 NUL 或真正非法 UTF-8 的正文', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-work-binary-'));
    try {
      writeFileSync(
        path.join(root, 'nul.bin'),
        Buffer.concat([Buffer.from('@topos/plugin-work', 'utf8'), Buffer.from([0])]),
      );
      writeFileSync(
        path.join(root, 'invalid.bin'),
        Buffer.concat([Buffer.from([0xff]), Buffer.from('@topos/plugin-work', 'utf8')]),
      );

      expect(ownershipLeaksIn(root)).toEqual([]);
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { WORK_DIRECTORY_NAME, workRootOf } from '@/path';

const srcRoot = path.resolve(import.meta.dirname, '../src');

function sourceFilesIn(dir: string): readonly string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFilesIn(target);
    }
    return entry.isFile() && entry.name.endsWith('.ts') ? [target] : [];
  });
}

describe('Work 路径所有权', () => {
  it('由工作区目录派生插件私有目录', () => {
    const workspaceDir = path.join(path.sep, 'agent-home', 'workspaces', 'w1');

    expect(WORK_DIRECTORY_NAME).toBe('work');
    expect(workRootOf(workspaceDir)).toBe(path.join(workspaceDir, 'work'));
  });

  it('插件生产源码不再读取 Core 的 Work 路径字段', () => {
    const offenders = sourceFilesIn(srcRoot)
      .filter((file) => /scope\.paths\.work\b/u.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(srcRoot, file));

    expect(offenders).toEqual([]);
  });
});

/**
 * **`@` 引用在整个工作区里检索文件。**
 *
 * 判据一律落在盘上真有的字节上：用例往临时工作区里写文件，再看检索回的是不是它们。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import { searchWorkspaceFiles } from '@/workspace-file-search.js';

import { openWorkspace, withHost } from './support.js';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'topos-file-search-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(relative: string, body = 'x'): Promise<void> {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, body, 'utf8');
}

async function pathsFor(query: string, options?: Parameters<typeof searchWorkspaceFiles>[2]) {
  return (await searchWorkspaceFiles(root, query, options)).files.map((file) => file.path);
}

describe('工作区文件检索', () => {
  it('找得到工作区任意深度的项目文件，按相关度排序，上传目录照样在内', async () => {
    await put('src/features/composer.ts');
    await put('src/ui/app-composer.tsx');
    await put('docs/composer/readme.md');
    await put('uploads/composer-notes.txt');
    await put('other/unrelated.txt');

    expect(await pathsFor('composer')).toEqual([
      'src/features/composer.ts',
      'uploads/composer-notes.txt',
      'src/ui/app-composer.tsx',
      'docs/composer/readme.md',
    ]);
  });

  it('跳过 .git 与 node_modules，遵守根目录与子目录里的 .gitignore（含目录规则与取反）', async () => {
    await put('.git/config');
    await put('node_modules/pkg/target.js');
    await put('.gitignore', '# 注释\ndist/\n*.log\n!keep.log\n/only-root-target.txt\n');
    await put('dist/target.js');
    await put('logs/target.log');
    await put('logs/keep.log');
    await put('only-root-target.txt');
    await put('nested/only-root-target.txt');
    await put('pkg/.gitignore', 'generated\n');
    await put('pkg/generated/target.ts');
    await put('pkg/src/target.ts');

    const found = await pathsFor('target');
    expect(found.sort()).toEqual(['nested/only-root-target.txt', 'pkg/src/target.ts']);
    expect(await pathsFor('keep')).toEqual(['logs/keep.log']);
  });

  it('`**` 与带斜杠的规则按相对 .gitignore 所在目录锚定', async () => {
    await put('.gitignore', 'build/**/cache\ndocs/*.tmp\n');
    await put('build/a/b/cache/target.txt');
    await put('build/a/target.txt');
    await put('docs/target.tmp');
    await put('docs/sub/target.tmp');

    expect((await pathsFor('target')).sort()).toEqual([
      'build/a/target.txt',
      'docs/sub/target.tmp',
    ]);
  });

  it('遍历超出上限时停下并说明没列全；结果条数受限', async () => {
    for (let index = 0; index < 30; index += 1) {
      await put(`many/file-${String(index)}.txt`);
    }
    const capped = await searchWorkspaceFiles(root, 'file', { maxEntries: 10 });
    expect(capped.truncated).toBe(true);
    const limited = await searchWorkspaceFiles(root, 'file', { limit: 5 });
    expect(limited.files).toHaveLength(5);
    expect(limited.truncated).toBe(false);
  });

  it('不列符号链接与目录本身', async () => {
    await put('real/target.txt');
    const { symlink } = await import('node:fs/promises');
    await symlink(path.join(root, 'real'), path.join(root, 'link-dir'));
    await symlink(path.join(root, 'real/target.txt'), path.join(root, 'link-target.txt'));
    expect(await pathsFor('target')).toEqual(['real/target.txt']);
  });

  it('控制面 workspace.files.search 接在这条实现上', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspaceRoot = (await host.workspaceOf('w1')).scope.root;
      await mkdir(path.join(workspaceRoot, 'src'), { recursive: true });
      await writeFile(path.join(workspaceRoot, 'src', 'entry.ts'), 'x', 'utf8');
      const replied = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'workspace.files.search',
        params: { workspaceId: 'w1', query: 'entry' },
      });
      const result = 'result' in replied ? (replied.result as { files: { path: string }[] }) : null;
      expect(result?.files.map((file) => file.path)).toEqual(['src/entry.ts']);
    });
  });
});

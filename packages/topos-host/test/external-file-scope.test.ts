import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  ExternalFileLibraryUnavailableError,
  type ExternalTask,
} from '@topos/plugin-external-agent';
import { memoryFileLibrary } from './external-file-library-fixture.js';
import { ToposHost } from '@test/test-host.js';
import { externalRuntimeFor } from '@/external-agent-runtime.js';
import { publishExternalFile } from '@/external-output-files.js';
import { ExternalFileOutOfScopeError, externalFileNoticeOf } from '@/external-file-notice.js';

/**
 * 授权目录之外的改动**回显不回来**，是这一组用例守的那件事。
 *
 * 根因、真实数据与判据全文：`openspec/changes/topos-external-agent/diagnosis-file-echo.md`。
 * 一句话：认领判据从前钉死在单个 `directory.cwd` 上，而任务的授权范围由
 * `directory` 两格加上 `access.extraDirs` / `access.level` 共同决定。
 */
async function fixture(name: string) {
  const home = await mkdtemp(path.join(os.tmpdir(), `topos-${name}-`));
  const host = new ToposHost({ home, homedir: home });
  await host.createWorkspace('workspace');
  const owner = await externalRuntimeFor(host).openSession('workspace', 'parent');
  const files = memoryFileLibrary();
  return {
    home,
    owner,
    files,
    root: owner.workspace.scope.root,
    async close() {
      await host.closePluginDataScopes();
      host.dispose();
      await rm(home, { recursive: true, force: true });
    },
  };
}

function taskOf(
  directory: ExternalTask['directory'],
  access?: ExternalTask['access'],
): ExternalTask {
  return {
    id: 'task',
    ownerSessionId: 'parent',
    directory,
    ...(access === undefined ? {} : { access }),
  } as ExternalTask;
}

it('用户点过完全访问时，Agent 在执行目录之外真写过的文件仍然认领成产物', async () => {
  const box = await fixture('external-scope-full');
  try {
    const elsewhere = path.join(box.home, 'another-repo', 'packages', 'sdk', 'src');
    await mkdir(elsewhere, { recursive: true });
    await writeFile(path.join(elsewhere, 'shape-cache.ts'), 'EDITED_OUTSIDE');
    const task = taskOf({ project: box.root, cwd: box.root });
    const target = path.join(elsewhere, 'shape-cache.ts');

    const published = await publishExternalFile(
      box.owner,
      task,
      'turn',
      target,
      'write',
      box.files,
    );
    expect(published?.source).toBe(await realpath(target));
    const entry = box.files.published[0]!;
    expect(Buffer.from(entry.content).toString()).toBe('EDITED_OUTSIDE');
    expect(entry).toMatchObject({
      workspaceId: 'workspace',
      sessionId: 'parent',
      runId: 'turn',
      sourcePath: await realpath(target),
    });
    // 产物名保留足以认人的末几段，但不把用户主目录整条写进去。
    expect(entry.name).toBe('sdk/src/shape-cache.ts');
    expect(entry.name.startsWith('/')).toBe(false);
  } finally {
    await box.close();
  }
});

it('同一个文件只在正文里被提到时不认领，模型写一句链接换不来一份快照', async () => {
  const box = await fixture('external-scope-mention');
  try {
    const outside = path.join(box.home, 'outside');
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, 'secret.txt'), 'OUTSIDE_CONTENT');
    const task = taskOf({ project: box.root, cwd: box.root });

    await expect(
      publishExternalFile(
        box.owner,
        task,
        'turn',
        path.join(outside, 'secret.txt'),
        'mention',
        box.files,
      ),
    ).rejects.toBeInstanceOf(ExternalFileOutOfScopeError);
    expect(box.files.published).toEqual([]);
  } finally {
    await box.close();
  }
});

it('未交出整台机器时，认领范围只到额外可访问目录为止，再外一层仍然拒绝', async () => {
  const box = await fixture('external-scope-extra');
  try {
    const granted = path.join(box.home, 'granted');
    const ungranted = path.join(box.home, 'ungranted');
    await mkdir(granted, { recursive: true });
    await mkdir(ungranted, { recursive: true });
    await writeFile(path.join(granted, 'note.md'), 'GRANTED');
    await writeFile(path.join(ungranted, 'note.md'), 'UNGRANTED');
    const task = taskOf(
      { project: box.root, cwd: box.root },
      {
        level: 'workspace-write',
        extraDirs: [granted],
      },
    );

    const published = await publishExternalFile(
      box.owner,
      task,
      'turn',
      path.join(granted, 'note.md'),
      'write',
      box.files,
    );
    expect(published?.source).toBe(await realpath(path.join(granted, 'note.md')));
    await expect(
      publishExternalFile(
        box.owner,
        task,
        'turn',
        path.join(ungranted, 'note.md'),
        'write',
        box.files,
      ),
    ).rejects.toBeInstanceOf(ExternalFileOutOfScopeError);
  } finally {
    await box.close();
  }
});

it('隔离执行时项目目录本身也在认领范围内，工作树与源仓库不是二选一', async () => {
  const box = await fixture('external-scope-project');
  try {
    const worktree = path.join(box.home, 'worktree');
    const project = path.join(box.home, 'project');
    await mkdir(worktree, { recursive: true });
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, 'input.txt'), 'PROJECT_INPUT');
    const task = taskOf({ project, cwd: worktree }, { level: 'read-only' });

    const published = await publishExternalFile(
      box.owner,
      task,
      'turn',
      path.join(project, 'input.txt'),
      'write',
      box.files,
    );
    expect(published?.source).toBe(await realpath(path.join(project, 'input.txt')));
  } finally {
    await box.close();
  }
});

it('预览没生成时那句话不含异常前缀与内部判据，且说得出这是哪个文件与下一步', () => {
  const message = externalFileNoticeOf(
    '/tmp/whatever/shape-cache.ts',
    new ExternalFileOutOfScopeError('/tmp/whatever/shape-cache.ts'),
  );
  expect(message.includes('Error')).toBe(false);
  expect(message.includes('任务目录')).toBe(false);
  expect(message.includes('shape-cache.ts')).toBe(true);
  // 三段式：发生了什么 / 为什么 / 接下来做什么，三句话都在。
  expect(
    message.split(/[：。]/u).filter((part) => part.trim() !== '').length,
  ).toBeGreaterThanOrEqual(3);
  const failure = externalFileNoticeOf('/tmp/a/b.ts', new Error('ENOENT: no such file'));
  expect(failure.includes('Error:')).toBe(false);
  expect(failure.includes('ENOENT')).toBe(true);
});

it('资料库这一侧够不着时，提示说得出是哪个文件、为什么、下一步做什么', () => {
  const message = externalFileNoticeOf(
    '/tmp/whatever/report.md',
    new ExternalFileLibraryUnavailableError(),
  );
  expect(message.includes('report.md')).toBe(true);
  expect(message.includes('Error')).toBe(false);
  expect(
    message.split(/[：。]/u).filter((part) => part.trim() !== '').length,
  ).toBeGreaterThanOrEqual(3);
  expect(message).not.toBe(externalFileNoticeOf('/tmp/whatever/report.md', new Error('x')));
});

import { access, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { gitFixture } from '@test/git-fixture.js';

it('钩子携带另一个仓库的 Git 环境时，夹具仍只修改新建的临时仓库', async () => {
  const decoy = await mkdtemp(path.join(os.tmpdir(), 'topos-git-env-'));
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_/iu.test(key)),
  );
  const decoyGit = path.join(decoy, '.git');
  let fixture: Awaited<ReturnType<typeof gitFixture>> | undefined;
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: decoy, env: clean, windowsHide: true });
    const before = await readFile(path.join(decoyGit, 'config'));
    await expect(access(path.join(decoyGit, 'index'))).rejects.toThrow();
    fixture = await gitFixture({
      ...clean,
      GIT_DIR: decoyGit,
      GIT_COMMON_DIR: decoyGit,
      GIT_WORK_TREE: decoy,
      GIT_INDEX_FILE: path.join(decoyGit, 'index'),
    });
    expect(await readFile(path.join(decoyGit, 'config'))).toEqual(before);
    await expect(access(path.join(decoyGit, 'index'))).rejects.toThrow();
    expect(await realpath(fixture.git(fixture.root, 'rev-parse', '--show-toplevel'))).toBe(
      await realpath(fixture.root),
    );
    expect(fixture.git(fixture.root, 'status', '--porcelain')).toBe('');
  } finally {
    await fixture?.close();
    await rm(decoy, { recursive: true, force: true });
  }
});

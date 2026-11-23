import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runProcess } from './process.mjs';

export async function prepareWorkspace(fixture, { git: useGit = true } = {}) {
  const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'topos-eval-'));
  const home = path.join(root, 'home');
  const files = path.join(home, 'users', 'local', 'workspaces', 'eval', 'files');
  const clean = () => fs.rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  try {
    await fs.mkdir(files, { recursive: true });
    await fs.cp(fixture, files, {
      recursive: true,
      filter: async (source) => {
        if (
          ['.git', 'node_modules', '__pycache__', '.pytest_cache', '.hypothesis'].includes(
            path.basename(source),
          )
        ) {
          return false;
        }
        return !(await fs.lstat(source)).isSymbolicLink();
      },
    });
    if (!useGit) {
      return { home, files, clean };
    }
    const env = {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: os.devNull,
    };
    const git = async (...args) => {
      const result = await runProcess('git', args, { cwd: files, env, timeoutMs: 120_000 });
      if (result.exitCode !== 0 || result.reason) {
        throw new Error(
          `评测 Git 初始化失败 ${args[0]}：${result.reason ?? result.exitCode}（${result.wallMs} ms）`,
        );
      }
    };
    await git('init', '--quiet', '-b', 'main');
    await git('add', '--all');
    await git(
      '-c',
      'user.name=Eval',
      '-c',
      'user.email=eval@localhost',
      '-c',
      `core.hooksPath=${os.devNull}`,
      'commit',
      '--quiet',
      '-m',
      'Initial fixture',
    );
    return { home, files, clean };
  } catch (error) {
    await clean();
    throw error;
  }
}

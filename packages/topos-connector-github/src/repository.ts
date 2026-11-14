import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const REPO = /^[a-z\d](?:[a-z\d-]{0,38})\/[a-z\d_.-]{1,100}$/iu;

export function validRepository(value: string): boolean {
  const name = value.split('/')[1];
  return REPO.test(value) && name !== '.' && name !== '..';
}

export function githubRemote(value: string): string | undefined {
  const match =
    /^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)([^\s]+)$/iu.exec(
      value,
    );
  const repo = match?.[1]?.replace(/\/$/u, '').replace(/\.git$/iu, '');
  return repo !== undefined && validRepository(repo) ? repo : undefined;
}

export function distinctRepositories(urls: readonly string[]): string[] {
  const repos = new Map<string, string>();
  for (const url of urls) {
    const repo = githubRemote(url);
    if (repo !== undefined && !repos.has(repo.toLowerCase())) {
      repos.set(repo.toLowerCase(), repo);
    }
  }
  return [...repos.values()];
}

async function git(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
  const { stdout } = await exec('git', args, {
    cwd,
    env: Object.fromEntries(
      Object.entries(process.env).filter(([name]) => !/^(GIT_|TOPOS_|GITHUB_TOKEN$)/iu.test(name)),
    ),
    signal,
    timeout: 10_000,
    maxBuffer: 256 * 1024,
    windowsHide: true,
  });
  return stdout;
}

export async function localRepository(project: string, signal?: AbortSignal) {
  try {
    const root = await realpath(
      (await git(await realpath(project), ['rev-parse', '--show-toplevel'], signal)).trim(),
    );
    const output = await git(root, ['remote', '-v'], signal);
    const repos = distinctRepositories(
      output.split('\n').flatMap((line) => {
        const match = /^[^\t]+\t(.+) \(fetch\)$/u.exec(line);
        return match?.[1] === undefined ? [] : [match[1]];
      }),
    );
    return { root, repos };
  } catch {
    signal?.throwIfAborted();
    return { root: null, repos: [] };
  }
}

export async function repairCommit(
  root: string,
  head: string | undefined,
  signal?: AbortSignal,
): Promise<string> {
  if (head !== undefined && !/^[a-f0-9]{40}$/u.test(head)) {
    throw new Error('PR 源提交无效。');
  }
  try {
    const commit = (
      await git(root, ['rev-parse', '--verify', `${head ?? 'HEAD'}^{commit}`], signal)
    ).trim();
    if (/^[a-f0-9]{40}$/u.test(commit) && (head === undefined || head === commit)) {
      return commit;
    }
  } catch {
    signal?.throwIfAborted();
  }
  throw new Error(
    head === undefined
      ? '本地仓库没有可用的当前提交。'
      : '本地仓库没有此 PR 的源提交，请先获取该提交，再重试。',
  );
}

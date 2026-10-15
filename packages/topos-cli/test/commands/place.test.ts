/**
 * 状态栏上的"我在哪儿"（tasks 3.2）。
 *
 * 一条纪律：**读不出来就是缺省，绝不编一个"未知分支"**。状态栏上一个假的分支名
 * 比没有分支名危险得多——它会让人以为自己在某个分支上，而其实不在任何分支上。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { gitBranchOf, shortenPath } from '@/commands/place.js';

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 造一个只有 `.git/HEAD` 的目录树。**不起 git**：状态栏也不该起。 */
function repo(head: string | undefined, options: { readonly pointerFile?: boolean } = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'topos-place-'));
  made.push(root);
  const gitDir = path.join(root, options.pointerFile === true ? 'real-git' : '.git');
  if (head !== undefined) {
    mkdirSync(gitDir, { recursive: true });
    writeFileSync(path.join(gitDir, 'HEAD'), head);
  }
  if (options.pointerFile === true) {
    writeFileSync(path.join(root, '.git'), `gitdir: ${gitDir}\n`);
  }
  return root;
}

describe('分支名', () => {
  it('从 .git/HEAD 里读出分支名，不起子进程', () => {
    expect(gitBranchOf(repo('ref: refs/heads/feature/x\n'))).toBe('feature/x');
  });

  it('从子目录往上找得到——命令行可能在仓库深处被敲下', () => {
    const root = repo('ref: refs/heads/main\n');
    const deep = path.join(root, 'a', 'b', 'c');
    mkdirSync(deep, { recursive: true });

    expect(gitBranchOf(deep)).toBe('main');
  });

  it('worktree / 子模块那种指针文件也认', () => {
    expect(gitBranchOf(repo('ref: refs/heads/wt\n', { pointerFile: true }))).toBe('wt');
  });

  it('游离头指针不给短 sha——那不是分支', () => {
    expect(gitBranchOf(repo('9f8e7d6c5b4a39281706f5e4d3c2b1a098765432\n'))).toBeUndefined();
  });

  it('不在仓库里就是缺省', () => {
    expect(gitBranchOf(repo(undefined))).toBeUndefined();
  });

  it('`.git` 在但 HEAD 读不出来时同样是缺省，而不是抛', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'topos-place-'));
    made.push(root);
    mkdirSync(path.join(root, '.git'), { recursive: true });

    expect(gitBranchOf(root)).toBeUndefined();
  });
});

describe('路径缩写', () => {
  it('家目录压成 ~：前缀恰恰是最没信息量的一段', () => {
    expect(shortenPath('/home/someone/code/topos', '/home/someone')).toBe('~/code/topos');
  });

  it('恰好是家目录本身时就是一个 ~', () => {
    expect(shortenPath('/home/someone', '/home/someone')).toBe('~');
  });

  it('不在家目录下时原样保留', () => {
    expect(shortenPath('/opt/topos', '/home/someone')).toBe('/opt/topos');
  });

  it('取不到家目录时也不该改写路径', () => {
    expect(shortenPath('/opt/topos', undefined)).toBe('/opt/topos');
  });
});

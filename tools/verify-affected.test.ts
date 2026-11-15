import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { withoutGitRepositoryEnvironment } from './affected-tests.mjs';
import { verifyReceipt } from './affected-tests-receipt.mjs';
import { pushInputForHead, runAffectedWithReceipt } from './verify-affected.mjs';

const temporary: string[] = [];

afterEach(() => {
  for (const directory of temporary.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: withoutGitRepositoryEnvironment(process.env),
  }).trim();
}

/** 带 origin/main 跟踪引用的仓库：HEAD 在 main 之上多一笔提交。 */
function repositoryWithRemote(): { root: string; head: string; base: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'verify-affected-'));
  temporary.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'verify@***');
  git(root, 'config', 'user.name', 'verify');
  writeFileSync(path.join(root, 'a.txt'), 'a\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  const base = git(root, 'rev-parse', 'HEAD');
  git(root, 'update-ref', 'refs/remotes/origin/main', base);
  git(root, 'checkout', '-q', '-b', 'feat/x');
  writeFileSync(path.join(root, 'b.txt'), 'b\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'feat');
  return { root, head: git(root, 'rev-parse', 'HEAD'), base };
}

function receiptsDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'receipts-'));
  temporary.push(dir);
  return dir;
}

const plan = { script: 'test', packages: ['@topos/tools'] };

describe('受影响测试与回执的联动', () => {
  test('没有回执时运行测试并按 origin/main 的合并基础写回执', () => {
    const { root, head, base } = repositoryWithRemote();
    const dir = receiptsDir();
    const calls: string[] = [];
    const input = pushInputForHead(root, 'origin');
    expect(input).toBe(`refs/heads/feat/x ${head} refs/heads/feat/x ${'0'.repeat(40)}\n`);
    const outcome = runAffectedWithReceipt(input, root, 'origin', {
      dir,
      log: () => {},
      mode: 'full',
      runTests: (received) => {
        calls.push(received);
        return { plans: [plan] };
      },
    });
    expect(calls).toEqual([input]);
    expect(outcome.skipped).toBe(false);
    const verified = verifyReceipt(root, { dir });
    expect(verified.ok).toBe(true);
    expect(verified.receipt?.base).toBe(base);
    expect(verified.receipt?.plans).toEqual([plan]);
  });

  test('同一 tree 已有回执时跳过测试并在日志里说明', () => {
    const { root } = repositoryWithRemote();
    const dir = receiptsDir();
    const input = pushInputForHead(root, 'origin');
    const first = { runs: 0 };
    const runTests = () => {
      first.runs += 1;
      return { plans: [plan] };
    };
    runAffectedWithReceipt(input, root, 'origin', { dir, log: () => {}, runTests });
    const logged: string[] = [];
    const outcome = runAffectedWithReceipt(input, root, 'origin', {
      dir,
      log: (message) => logged.push(message),
      runTests,
    });
    expect(first.runs).toBe(1);
    expect(outcome.skipped).toBe(true);
    expect(outcome.plans).toEqual([plan]);
    expect(logged.join('')).toContain('--force');
  });

  test('同一 tree 换推送基准后必须运行该范围的测试', () => {
    const { root, head } = repositoryWithRemote();
    const dir = receiptsDir();
    const ref = 'refs/heads/feat/x';
    const calls: string[] = [];
    const options = {
      dir,
      log: () => {},
      runTests: (input: string) => {
        calls.push(input);
        return { plans: [plan] };
      },
    };
    const first = pushInputForHead(root, 'origin');
    const next = `${ref} ${head} ${ref} ${head}\n`;
    runAffectedWithReceipt(first, root, 'origin', options);
    expect(runAffectedWithReceipt(next, root, 'origin', options).skipped).toBe(false);
    expect(calls).toEqual([first, next]);
    expect(verifyReceipt(root, { dir }).receipt?.base).toBe(head);
  });

  test('重写分支时将默认分支引用解析为回执提交号', () => {
    const { root, head, base } = repositoryWithRemote();
    const dir = receiptsDir();
    const ref = 'refs/heads/feat/x';
    git(root, 'checkout', '-q', '-b', 'old-remote', base);
    writeFileSync(path.join(root, 'old.txt'), 'old\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'old');
    const oldHead = git(root, 'rev-parse', 'HEAD');
    git(root, 'checkout', '-q', 'feat/x');
    const result = runAffectedWithReceipt(`${ref} ${head} ${ref} ${oldHead}\n`, root, 'origin', {
      dir,
      log: () => {},
      runTests: () => ({ plans: [plan] }),
    });
    expect(result.receiptPath).toBeTruthy();
    expect(verifyReceipt(root, { dir }).receipt?.base).toBe(base);
  });

  test('测试期间默认分支变化时不写出旧基准回执', () => {
    const { root, head } = repositoryWithRemote();
    const dir = receiptsDir();
    const input = pushInputForHead(root, 'origin');
    expect(() =>
      runAffectedWithReceipt(input, root, 'origin', {
        dir,
        log: () => {},
        runTests: () => {
          git(root, 'update-ref', 'refs/remotes/origin/main', head);
          return { plans: [plan] };
        },
      }),
    ).toThrow(/推送基准发生变化/u);
    expect(verifyReceipt(root, { dir }).ok).toBe(false);
  });

  test('--force 忽略已有回执重新运行', () => {
    const { root } = repositoryWithRemote();
    const dir = receiptsDir();
    const input = pushInputForHead(root, 'origin');
    const first = { runs: 0 };
    const runTests = () => {
      first.runs += 1;
      return { plans: [plan] };
    };
    runAffectedWithReceipt(input, root, 'origin', { dir, log: () => {}, runTests });
    runAffectedWithReceipt(input, root, 'origin', { dir, log: () => {}, runTests, force: true });
    expect(first.runs).toBe(2);
  });

  test('测试失败时不写回执', () => {
    const { root } = repositoryWithRemote();
    const dir = receiptsDir();
    const input = pushInputForHead(root, 'origin');
    expect(() =>
      runAffectedWithReceipt(input, root, 'origin', {
        dir,
        log: () => {},
        runTests: () => {
          throw new Error('测试失败');
        },
      }),
    ).toThrow(/测试失败/u);
    expect(verifyReceipt(root, { dir }).ok).toBe(false);
  });

  test('没有待推更新时沿用原路径且不写回执', () => {
    const { root } = repositoryWithRemote();
    const dir = mkdtempSync(path.join(tmpdir(), 'verify-affected-receipts-'));
    temporary.push(dir);
    const calls: string[] = [];
    const runTests = ((input: string) => {
      calls.push(input);
      return { plans: [] };
    }) as never;
    const outcome = runAffectedWithReceipt('', root, 'origin', { dir, log: () => {}, runTests });
    expect(calls).toEqual(['']);
    expect(outcome).toEqual({ skipped: false, plans: [], receiptPath: null });
    expect(verifyReceipt(root, { dir }).ok).toBe(false);
  });

  test('没有 origin/main 时明确要求 fetch', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'verify-affected-'));
    temporary.push(root);
    git(root, 'init', '-q', '-b', 'main');
    git(root, 'config', 'user.email', 'verify@***');
    git(root, 'config', 'user.name', 'verify');
    writeFileSync(path.join(root, 'a.txt'), 'a\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'init');
    expect(() => pushInputForHead(root, 'origin')).toThrow(/git fetch origin main/u);
  });
});

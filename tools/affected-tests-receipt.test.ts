import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { withoutGitRepositoryEnvironment } from './affected-tests.mjs';
import {
  receiptHint,
  receiptPathOf,
  receiptProblem,
  receiptsDirOf,
  renderReceipt,
  runReceiptCommand,
  verifyReceipt,
  writeReceiptForHead,
} from './affected-tests-receipt.mjs';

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

function repository(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'receipt-repo-'));
  temporary.push(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 'receipt@***');
  git(root, 'config', 'user.name', 'receipt');
  writeFileSync(path.join(root, 'a.txt'), 'a\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}

function receiptsDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'receipts-'));
  temporary.push(dir);
  return dir;
}

const plan = { script: 'test', packages: ['@topos/tools'] };

describe('受影响测试回执', () => {
  test('回执目录优先取环境变量，否则落在用户缓存目录', () => {
    expect(receiptsDirOf({ TOPOS_TEST_RECEIPTS_DIR: '/x/receipts' }, '/home/u')).toBe(
      '/x/receipts',
    );
    expect(receiptsDirOf({}, '/home/u')).toBe(
      path.join('/home/u', '.cache', 'topos', 'test-receipts'),
    );
    expect(receiptPathOf('/r', 'a'.repeat(40))).toBe(path.join('/r', `${'a'.repeat(40)}.json`));
  });

  test('写入回执按 HEAD 的 tree 命名并记录计划', () => {
    const root = repository();
    const dir = receiptsDir();
    const now = new Date('2026-10-27T10:00:00.000Z');
    const written = writeReceiptForHead(root, [plan], { dir, now, base: 'b'.repeat(40) });
    const tree = git(root, 'rev-parse', 'HEAD^{tree}');
    const head = git(root, 'rev-parse', 'HEAD');
    expect(written.path).toBe(receiptPathOf(dir, tree));
    const stored = JSON.parse(readFileSync(written.path, 'utf8'));
    expect(stored).toEqual({
      version: 1,
      tree,
      head,
      base: 'b'.repeat(40),
      plans: [plan],
      finishedAt: now.toISOString(),
    });
  });

  test('工作树不干净时拒绝写回执', () => {
    const root = repository();
    const dir = receiptsDir();
    writeFileSync(path.join(root, 'a.txt'), 'changed\n');
    expect(() => writeReceiptForHead(root, [plan], { dir, now: new Date() })).toThrow(/未提交/u);
    writeFileSync(path.join(root, 'b.txt'), 'new\n');
    expect(() => writeReceiptForHead(root, [plan], { dir, now: new Date() })).toThrow(/未提交/u);
  });

  test('校验：没有回执时失败并指出生成命令', () => {
    const root = repository();
    const dir = receiptsDir();
    const outcome = verifyReceipt(root, { dir });
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain('pnpm verify:affected');
    expect(receiptHint(git(root, 'rev-parse', 'HEAD^{tree}'))).toContain('pnpm verify:affected');
  });

  test('校验：同一 tree 的回执通过，提交信息改写后仍有效', () => {
    const root = repository();
    const dir = receiptsDir();
    writeReceiptForHead(root, [plan], { dir, now: new Date() });
    git(root, 'commit', '-q', '--amend', '-m', 'reworded');
    const outcome = verifyReceipt(root, { dir });
    expect(outcome.ok).toBe(true);
    expect(outcome.receipt?.plans).toEqual([plan]);
  });

  test('校验：内容变了回执失效', () => {
    const root = repository();
    const dir = receiptsDir();
    writeReceiptForHead(root, [plan], { dir, now: new Date() });
    // 改的必须是代码：根目录的 .md / .txt 属于说明文件，按沿用规则不会让回执失效。
    writeFileSync(path.join(root, 'b.ts'), 'export {};\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'change');
    expect(verifyReceipt(root, { dir }).ok).toBe(false);
  });

  test('沿用：回执之后只改了设计文档与规则时，沿用祖先提交的回执并写明来源', () => {
    const root = repository();
    const dir = receiptsDir();
    writeReceiptForHead(root, [plan], { dir, base: null });
    const tested = git(root, 'rev-parse', 'HEAD');
    mkdirSync(path.join(root, 'openspec/changes/x'), { recursive: true });
    writeFileSync(path.join(root, 'openspec/changes/x/tasks.md'), '- [x] 记一笔\n');
    writeFileSync(path.join(root, 'README.md'), '说明\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'docs');

    const outcome = verifyReceipt(root, { dir });
    expect(outcome.ok).toBe(true);
    expect(outcome.ok && outcome.inherited?.from).toBe(tested);
    expect(outcome.ok && outcome.inherited?.files).toEqual([
      'README.md',
      'openspec/changes/x/tasks.md',
    ]);
  });

  test('沿用：被测试读取的文档改了就不沿用（按 change 目录名或文件名认引用）', () => {
    const root = repository();
    mkdirSync(path.join(root, 'tools'), { recursive: true });
    writeFileSync(
      path.join(root, 'tools/rules.test.ts'),
      "readFileSync('control/rules/ux-design-workflow.md'); readFileSync('openspec/changes/topos-pet/assets');\n",
    );
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'tests');
    const dir = receiptsDir();
    writeReceiptForHead(root, [plan], { dir, base: null });

    mkdirSync(path.join(root, 'control/rules'), { recursive: true });
    writeFileSync(path.join(root, 'control/rules/ux-design-workflow.md'), '改了\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'rule');
    expect(verifyReceipt(root, { dir }).ok).toBe(false);

    git(root, 'reset', '-q', '--hard', 'HEAD~1');
    mkdirSync(path.join(root, 'openspec/changes/topos-pet/assets'), { recursive: true });
    writeFileSync(path.join(root, 'openspec/changes/topos-pet/assets/mark.png'), 'x');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'asset');
    expect(verifyReceipt(root, { dir }).ok).toBe(false);

    git(root, 'reset', '-q', '--hard', 'HEAD~1');
    mkdirSync(path.join(root, 'openspec/changes/topos-other'), { recursive: true });
    writeFileSync(path.join(root, 'openspec/changes/topos-other/tasks.md'), '- [x]\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'unread doc');
    expect(verifyReceipt(root, { dir }).ok).toBe(true);
  });

  test('沿用：回执之后碰了代码就失效', () => {
    const root = repository();
    const dir = receiptsDir();
    writeReceiptForHead(root, [plan], { dir, base: null });
    mkdirSync(path.join(root, 'openspec/changes/x'), { recursive: true });
    writeFileSync(path.join(root, 'openspec/changes/x/design.md'), '设计\n');
    writeFileSync(path.join(root, 'b.ts'), 'export {};\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'code');

    expect(verifyReceipt(root, { dir }).ok).toBe(false);
  });

  test('沿用：把代码改名成文档不算纯文档改动', () => {
    const root = repository();
    writeFileSync(path.join(root, 'src.ts'), 'export const a = 1;\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'src');
    const dir = receiptsDir();
    writeReceiptForHead(root, [plan], { dir, base: null });
    mkdirSync(path.join(root, 'control/rules'), { recursive: true });
    git(root, 'mv', 'src.ts', 'control/rules/moved.md');
    git(root, 'commit', '-q', '-m', 'mv');

    expect(verifyReceipt(root, { dir }).ok).toBe(false);
  });

  test('沿用：不要求祖先关系，代码相同就成立；代码不同就不成立', () => {
    const root = repository();
    git(root, 'checkout', '-q', '-b', 'side');
    writeFileSync(path.join(root, 'side.md'), '旁支说明\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'side-docs');
    const dir = receiptsDir();
    writeReceiptForHead(root, [plan], { dir, base: null });
    git(root, 'checkout', '-q', 'main');
    writeFileSync(path.join(root, 'README.md'), '说明\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'docs');
    expect(verifyReceipt(root, { dir }).ok).toBe(true);

    writeFileSync(path.join(root, 'c.ts'), 'export {};\n');
    git(root, 'add', '.');
    git(root, 'commit', '-q', '-m', 'code');
    expect(verifyReceipt(root, { dir }).ok).toBe(false);
  });

  test('沿用：回执记的提交在本仓库里取不到时跳过，不报错', () => {
    const root = repository();
    const dir = receiptsDir();
    writeReceiptForHead(root, [plan], { dir, base: null });
    const tree = git(root, 'rev-parse', 'HEAD^{tree}');
    const original = JSON.parse(readFileSync(receiptPathOf(dir, tree), 'utf8'));
    rmSync(receiptPathOf(dir, tree));
    const orphan = 'f'.repeat(40);
    writeFileSync(
      receiptPathOf(dir, orphan),
      JSON.stringify({ ...original, tree: orphan, head: 'e'.repeat(40) }),
    );
    expect(verifyReceipt(root, { dir }).ok).toBe(false);
  });

  test('回执形状校验拒绝改写过的文件', () => {
    const tree = 'c'.repeat(40);
    const good = {
      version: 1,
      tree,
      head: 'd'.repeat(40),
      base: null,
      plans: [plan],
      finishedAt: '2026-10-27T10:00:00.000Z',
    };
    expect(receiptProblem(good, tree)).toBeNull();
    expect(receiptProblem({ ...good, tree: 'e'.repeat(40) }, tree)).toMatch(/tree/u);
    expect(receiptProblem({ ...good, plans: 'none' }, tree)).toMatch(/plans/u);
    expect(receiptProblem({ ...good, plans: [{ packages: [] }] }, tree)).toMatch(/plans/u);
    expect(receiptProblem({ ...good, finishedAt: 'yesterday' }, tree)).toMatch(/finishedAt/u);
    expect(receiptProblem({ ...good, head: 'short' }, tree)).toMatch(/head/u);
    expect(receiptProblem(null, tree)).not.toBeNull();
  });

  test('空计划的回执通过但输出里写明没有测试计划', () => {
    const root = repository();
    const dir = receiptsDir();
    writeReceiptForHead(root, [], { dir, now: new Date() });
    const outcome = verifyReceipt(root, { dir });
    expect(outcome.ok).toBe(true);
    expect(renderReceipt(outcome.receipt!)).toMatch(/0 个测试计划/u);
  });

  test('输出只由回执决定，不含运行目录与时间', () => {
    const receipt = {
      version: 1,
      tree: 'c'.repeat(40),
      head: 'd'.repeat(40),
      base: null,
      plans: [plan],
      finishedAt: '2026-10-27T10:00:00.000Z',
    };
    const first = renderReceipt(receipt);
    expect(first).toBe(renderReceipt({ ...receipt }));
    expect(first).toContain('"plans"');
    expect(first).not.toContain(tmpdir());
    expect(first.trimEnd().split('\n').at(-1)).toMatch(/1 个测试计划/u);
  });

  test('verify 子命令：成功时输出回执、失败时非零并提示', () => {
    const root = repository();
    const dir = receiptsDir();
    const output: string[] = [];
    const errors: string[] = [];
    const io = {
      out: (text: string) => output.push(text),
      err: (text: string) => errors.push(text),
    };
    expect(runReceiptCommand(['verify'], root, { dir, io })).toBe(1);
    expect(errors.join('')).toContain('pnpm verify:affected');
    writeReceiptForHead(root, [plan], { dir, now: new Date() });
    expect(runReceiptCommand(['verify'], root, { dir, io })).toBe(0);
    expect(output.join('')).toContain('"plans"');
  });

  test('write 子命令：从标准输入读取计划', () => {
    const root = repository();
    const dir = receiptsDir();
    const io = { out: () => {}, err: () => {} };
    const input = JSON.stringify({ plans: [plan], base: 'b'.repeat(40) });
    expect(runReceiptCommand(['write'], root, { dir, io, input })).toBe(0);
    expect(verifyReceipt(root, { dir }).receipt?.base).toBe('b'.repeat(40));
    expect(runReceiptCommand(['write'], root, { dir, io, input: '{"plans":"x"}' })).toBe(1);
    expect(runReceiptCommand(['nope'], root, { dir, io })).toBe(2);
  });
});

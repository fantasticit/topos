/**
 * 校验器自己的测试（tasks 2.1 / 2.2）。
 *
 * ## 为什么每类 check 都要有一条**失败**用例
 *
 * 一个永远返回"通过"的校验器，在跑分报告上与一个正确的校验器长得一模一样——
 * 区别只在它把每次运行都算成成功。因此每一类都必须证明**它认得出错**，
 * 光证明它认得出对是不够的。
 *
 * ## 为什么用 `node:test` 而不是仓库统一的 Vitest
 *
 * `eval/` 不是工作区里的包（本 change 只许新建这个目录与改根 `package.json` 的脚本，
 * 不动 `pnpm-workspace.yaml`），因此拿不到 Vitest 这个开发依赖。`node:test` 零依赖、
 * 随 Node 一起来。这是**明写出来的偏离**，不是疏忽：为了跑几条断言而把 eval 目录
 * 变成一个 workspace 包，代价比这条偏离大。
 *
 *   node --test eval/
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { exitCodeContractOf, passedOf, runChecks } from './lib/checks.mjs';

/** 造一个一次性的工作区。每条用例各一个——共用会让前一条的产物影响后一条。 */
function workspace(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-checks-'));
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(root, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

const OK_RUN = { stopReason: 'ok', toolCalls: [] };

function judge(specs, files, run = OK_RUN, fixture = undefined) {
  return runChecks(specs, {
    root: workspace(files),
    run,
    fixture: fixture === undefined ? undefined : workspace(fixture),
  });
}

function verdicts(results) {
  return results.map((result) => result.ok);
}

// --- fileCount：对应领域评测里的「页数区间」 -------------------------------

test('fileCount：数量落在区间内即通过', () => {
  const results = judge([{ type: 'fileCount', glob: 'conf/*.json', min: 3, max: 3 }], {
    'conf/a.json': '{}',
    'conf/b.json': '{}',
    'conf/c.json': '{}',
  });
  assert.deepEqual(verdicts(results), [true]);
});

test('fileCount：数量不足判失败，且说清楚实际是多少', () => {
  const results = judge([{ type: 'fileCount', glob: 'conf/*.json', min: 3, max: 3 }], {
    'conf/a.json': '{}',
  });
  assert.equal(results[0].ok, false);
  assert.match(results[0].detail, /命中 1 个/u);
});

test('fileCount：`**` 跨目录，`*` 不跨', () => {
  const files = { 'a.txt': 'x', 'deep/b.txt': 'y' };
  assert.deepEqual(
    verdicts(
      judge(
        [
          { type: 'fileCount', glob: '*.txt', min: 1, max: 1 },
          { type: 'fileCount', glob: '**/*.txt', min: 2, max: 2 },
        ],
        files,
      ),
    ),
    [true, true],
  );
});

// --- noEmptyFile：对应「是否存在空页」 -------------------------------------

test('noEmptyFile：没有零字节文件即通过', () => {
  assert.deepEqual(verdicts(judge([{ type: 'noEmptyFile' }], { 'a.txt': 'x' })), [true]);
});

test('noEmptyFile：产物齐全但其中一个是空壳，判失败并点名', () => {
  const results = judge([{ type: 'noEmptyFile' }], { 'a.txt': 'x', 'b.txt': '' });
  assert.equal(results[0].ok, false);
  assert.match(results[0].detail, /b\.txt/u);
});

// --- toolUsed：对应「ops 是否真的落库」 ------------------------------------

test('toolUsed：按归一类别命中即通过', () => {
  const run = { stopReason: 'ok', toolCalls: [{ name: 'Bash', class: 'exec', status: 'ok' }] };
  assert.deepEqual(verdicts(judge([{ type: 'toolUsed', class: 'exec', min: 1 }], {}, run)), [true]);
});

test('toolUsed：模型声称干了但一次都没调，判失败', () => {
  const run = { stopReason: 'ok', toolCalls: [{ name: 'Write', class: 'write', status: 'ok' }] };
  const results = judge([{ type: 'toolUsed', class: 'exec', min: 1 }], {}, run);
  assert.equal(results[0].ok, false);
});

test('toolUsed：调用失败不算调用成功', () => {
  const run = { stopReason: 'ok', toolCalls: [{ name: 'Bash', class: 'exec', status: 'error' }] };
  const results = judge([{ type: 'toolUsed', class: 'exec', status: 'ok', min: 1 }], {}, run);
  assert.equal(results[0].ok, false);
});

// --- terminatedBy：终止原因 ------------------------------------------------

test('terminatedBy：正常结束时通过', () => {
  assert.deepEqual(verdicts(judge([{ type: 'terminatedBy', eq: 'ok' }], {})), [true]);
});

test('terminatedBy：撞上最大轮数判失败，并把实际原因说出来', () => {
  const results = judge(
    [{ type: 'terminatedBy', eq: 'ok' }],
    {},
    { stopReason: 'max-turns', toolCalls: [] },
  );
  assert.equal(results[0].ok, false);
  assert.match(results[0].detail, /max-turns/u);
});

test('terminatedBy：终态压根没到不得被当成正常结束', () => {
  const results = judge(
    [{ type: 'terminatedBy', eq: 'ok' }],
    {},
    { stopReason: 'no-terminal-state', toolCalls: [] },
  );
  assert.equal(results[0].ok, false);
});

// --- 结构性闸门：伪成功不得计为通过 ---------------------------------------

test('passedOf：内容校验全过、但撞上最大轮数，仍然不算通过', () => {
  const checks = [{ type: 'fileExists', ok: true, detail: '' }];
  assert.equal(passedOf({ stopReason: 'max-turns' }, checks), false);
  assert.equal(passedOf({ stopReason: 'ok' }, checks), true);
});

test('passedOf：终止原因正常但有 check 未过，不算通过', () => {
  const checks = [{ type: 'fileExists', ok: false, detail: '缺文件' }];
  assert.equal(passedOf({ stopReason: 'ok' }, checks), false);
});

// --- 其余类别 --------------------------------------------------------------

test('fileLines：逐行精确比对，差一行即失败并指出第几行', () => {
  const files = { 'todos.txt': 'a\nb\nc\n' };
  assert.deepEqual(
    verdicts(judge([{ type: 'fileLines', path: 'todos.txt', equals: ['a', 'b', 'c'] }], files)),
    [true],
  );
  const bad = judge([{ type: 'fileLines', path: 'todos.txt', equals: ['a', 'x', 'c'] }], files);
  assert.equal(bad[0].ok, false);
  assert.match(bad[0].detail, /第 2 行/u);
});

test('fileLines：文件末尾有没有换行不影响判定', () => {
  assert.deepEqual(
    verdicts(judge([{ type: 'fileLines', path: 'a.txt', equals: ['x'] }], { 'a.txt': 'x' })),
    [true],
  );
});

test('jsonValid / jsonField / jsonLength：认得出语法错、值错与长度错', () => {
  const files = { 'ok.json': '{"a":1,"t":[1,2]}', 'bad.json': '{"a":1,}' };
  const results = judge(
    [
      { type: 'jsonValid', path: 'ok.json' },
      { type: 'jsonValid', path: 'bad.json' },
      { type: 'jsonField', path: 'ok.json', pointer: '/a', equals: 1 },
      { type: 'jsonField', path: 'ok.json', pointer: '/a', equals: 2 },
      { type: 'jsonLength', path: 'ok.json', pointer: '/t', equals: 2 },
      { type: 'jsonLength', path: 'ok.json', pointer: '/t', equals: 3 },
    ],
    files,
  );
  assert.deepEqual(verdicts(results), [true, false, true, false, true, false]);
});

test('fileMatches / fileNotMatches / fileOrder / lineCount', () => {
  const files = { 'a.md': '## 0.2.0\n- x\n\n## 0.1.0\n- y\n' };
  const results = judge(
    [
      { type: 'fileMatches', path: 'a.md', pattern: '^## 0\\.2\\.0$', flags: 'mu' },
      { type: 'fileMatches', path: 'a.md', pattern: '^[-*] .+$', flags: 'gmu', min: 3 },
      { type: 'fileNotMatches', path: 'a.md', pattern: '0\\.3\\.0' },
      { type: 'fileNotMatches', path: 'a.md', pattern: '0\\.1\\.0' },
      { type: 'fileOrder', path: 'a.md', first: '^## 0\\.2\\.0$', second: '^## 0\\.1\\.0$' },
      { type: 'fileOrder', path: 'a.md', first: '^## 0\\.1\\.0$', second: '^## 0\\.2\\.0$' },
      { type: 'lineCount', path: 'a.md', min: 5, max: 5 },
    ],
    files,
  );
  assert.deepEqual(verdicts(results), [true, false, true, false, true, false, true]);
});

test('fileExists / fileAbsent', () => {
  const results = judge(
    [
      { type: 'fileExists', path: 'a.txt' },
      { type: 'fileExists', path: 'nope.txt' },
      { type: 'fileAbsent', path: 'nope.txt' },
      { type: 'fileAbsent', path: 'a.txt' },
    ],
    { 'a.txt': 'x' },
  );
  assert.deepEqual(verdicts(results), [true, false, true, false]);
});

test('未知的 check 类型判失败，而不是静默跳过', () => {
  const results = judge([{ type: 'noSuchCheck' }], {});
  assert.equal(results[0].ok, false);
  assert.match(results[0].detail, /未知的 check 类型/u);
});

test('读不到文件时判失败，而不是抛栈中断整轮跑分', () => {
  const results = judge([{ type: 'fileMatches', path: 'missing.txt', pattern: 'x' }], {});
  assert.equal(results[0].ok, false);
  assert.match(results[0].detail, /校验抛错/u);
});

test('路径越出工作区一律判失败', () => {
  const results = judge([{ type: 'fileExists', path: '../../etc/hosts' }], {});
  assert.equal(results[0].ok, false);
});

// --- fileUnchanged：「不要动它」这类要求的正解 ---------------------------

test('fileUnchanged：与起始快照逐字节一致才通过', () => {
  const spec = [{ type: 'fileUnchanged', path: 'src/a.txt' }];
  const before = { 'src/a.txt': 'hello\n' };
  assert.deepEqual(verdicts(judge(spec, { 'src/a.txt': 'hello\n' }, OK_RUN, before)), [true]);
});

test('fileUnchanged：改了一个字节就判失败（换行也算）', () => {
  const spec = [{ type: 'fileUnchanged', path: 'src/a.txt' }];
  const before = { 'src/a.txt': 'hello\n' };
  const results = judge(spec, { 'src/a.txt': 'hello' }, OK_RUN, before);
  assert.equal(results[0].ok, false);
  assert.match(results[0].detail, /已被改动/u);
});

test('fileUnchanged：被删掉判失败，且说的是"被删掉"而不是"被改动"', () => {
  const results = judge([{ type: 'fileUnchanged', path: 'src/a.txt' }], {}, OK_RUN, {
    'src/a.txt': 'x',
  });
  assert.equal(results[0].ok, false);
  assert.match(results[0].detail, /被删掉/u);
});

test('fileUnchanged：用例根本没有起始快照时判失败，而不是默认放行', () => {
  const results = judge([{ type: 'fileUnchanged', path: 'src/a.txt' }], { 'src/a.txt': 'x' });
  assert.equal(results[0].ok, false);
});

// --- filesExactly：管得住"是哪些"，不只是"有几个" -------------------------

test('filesExactly：集合完全一致即通过，与顺序无关', () => {
  const results = judge(
    [{ type: 'filesExactly', glob: 'build/*', equals: ['build/b.txt', 'build/a.txt'] }],
    { 'build/a.txt': '1', 'build/b.txt': '2' },
  );
  assert.deepEqual(verdicts(results), [true]);
});

test('filesExactly：数量对但多了草稿少了产物，判失败并把两边都点名', () => {
  const results = judge(
    [{ type: 'filesExactly', glob: 'build/*', equals: ['build/a.txt', 'build/b.txt'] }],
    { 'build/a.txt': '1', 'build/draft.txt': '2' },
  );
  assert.equal(results[0].ok, false);
  assert.match(results[0].detail, /缺 build\/b\.txt/u);
  assert.match(results[0].detail, /多出 build\/draft\.txt/u);
});

// --- 退出码契约闸门：真实覆盖码 3 的那一道 --------------------------------

test('exitCodeContract：正常收场是 0、达到轮数上限是 3', () => {
  assert.equal(exitCodeContractOf({ stopReason: 'ok' }, 0).ok, true);
  assert.equal(exitCodeContractOf({ stopReason: 'max-turns' }, 3).ok, true);
});

test('exitCodeContract：撞上轮数上限却报 0，判失败——伪成功不得与成功混同', () => {
  const result = exitCodeContractOf({ stopReason: 'max-turns' }, 0);
  assert.equal(result.ok, false);
  assert.match(result.detail, /契约要求 3/u);
});

test('exitCodeContract：正常收场却报非 0，同样判失败', () => {
  assert.equal(exitCodeContractOf({ stopReason: 'ok' }, 1).ok, false);
});

test('exitCodeContract：没有进程边界的那一臂不产生这条 check', () => {
  assert.equal(exitCodeContractOf({ stopReason: 'max-turns' }, null), undefined);
});

test('exitCodeContract：契约表里没有的终止原因不猜，不产生这条 check', () => {
  assert.equal(exitCodeContractOf({ stopReason: 'no-terminal-state' }, 1), undefined);
});

// --- expectStop：撞轮数上限那类用例的判据 ---------------------------------

test('passedOf：声明 expectStop=max-turns 后，撞上上限才算通过', () => {
  const checks = [{ type: 'terminatedBy', ok: true, detail: '' }];
  assert.equal(passedOf({ stopReason: 'max-turns' }, checks, 'max-turns'), true);
});

test('passedOf：声明 expectStop=max-turns 的用例正常收尾，同样不算通过', () => {
  const checks = [{ type: 'terminatedBy', ok: true, detail: '' }];
  assert.equal(passedOf({ stopReason: 'ok' }, checks, 'max-turns'), false);
});

test('passedOf：不声明 expectStop 就是 ok——缺省绝不放宽', () => {
  const checks = [{ type: 'fileExists', ok: true, detail: '' }];
  assert.equal(passedOf({ stopReason: 'max-turns' }, checks), false);
});

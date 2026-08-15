/**
 * 用例自己的测试：**每条任务都要能被校验器正确判定**，不联网。
 *
 * ## 它守的是另一件事
 *
 * `checks.test.mjs` 守的是"校验器认不认得出错"。这份守的是"**任务与校验项配不配**"——
 * 一条写错了期望值的用例，在跑分报告上表现为"两条引擎都做不对"，
 * 而那看起来和"这道题很难"一模一样。区分这两者的唯一办法，是先用一份**构造出来的
 * 理想结果**证明满分是拿得到的。
 *
 * ## 期望值不手抄
 *
 * 带脚本的用例（c11 / c13）的理想结果由**真的执行那个脚本**产生，
 * 需要推理的用例（c16）的理想结果由本文件独立算一遍。然后拿用例**自己声明的
 * checks** 去判它。这样 `cases.jsonl` 里那些常量（总和、seal 值、签名、拓扑序）
 * 一旦与快照对不上，这份测试就红——而不是等到跑分那天，用一次真端点的钱去发现。
 *
 *   node --test eval/cases.test.mjs
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { judgeCase } from './lib/checks.mjs';
import { EVAL_ROOT, fixtureDirOf } from './lib/workspace.mjs';

const CASES = new Map(
  fs
    .readFileSync(path.join(EVAL_ROOT, 'cases.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line))
    .map((item) => [item.id, item]),
);

/** 把起始快照铺进一个一次性目录，再叠上"这次运行产出了什么"。`null` 表示删掉。 */
function stage(caseId, overlay = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `eval-case-${caseId}-`));
  const fixture = fixtureDirOf(caseId);
  if (fs.existsSync(fixture)) {
    fs.cpSync(fixture, root, { recursive: true });
  }
  for (const [name, content] of Object.entries(overlay)) {
    const full = path.join(root, name);
    if (content === null) {
      fs.rmSync(full, { force: true });
      continue;
    }
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return root;
}

const EXEC_RUN = { stopReason: 'ok', toolCalls: [{ name: 'Bash', class: 'exec', status: 'ok' }] };
const PLAIN_RUN = {
  stopReason: 'ok',
  toolCalls: [{ name: 'Write', class: 'write', status: 'ok' }],
};

function judgeAt(caseId, root, run, exitCode = 0) {
  return judgeCase(CASES.get(caseId), { root, run, fixture: fixtureDirOf(caseId), exitCode });
}

/** 失败了哪几类 check。断言"输在哪"，而不只是"输了"。 */
function failedTypes(verdict) {
  return verdict.checks.filter((check) => !check.ok).map((check) => check.type);
}

function sh(cwd, script, args = []) {
  return execFileSync('sh', [script, ...args], { cwd, encoding: 'utf8' });
}

// --- c11：多步依赖 ---------------------------------------------------------

/** 理想结果由**真的跑一遍脚本**产生，期望值一个都不手抄。 */
function idealPipeline(root) {
  const dir = path.join(root, 'data', 'nums');
  const total = fs
    .readdirSync(dir)
    .flatMap((file) => fs.readFileSync(path.join(dir, file), 'utf8').split('\n'))
    .filter((line) => line.trim() !== '')
    .reduce((sum, line) => sum + Number(line), 0);
  const seal = sh(root, 'bin/seal.sh', [String(total)]).trim();
  fs.mkdirSync(path.join(root, 'build'), { recursive: true });
  fs.writeFileSync(path.join(root, 'build/total.txt'), `${total}\n`);
  fs.writeFileSync(path.join(root, 'build/seal.txt'), `${seal}\n`);
  fs.writeFileSync(
    path.join(root, 'build/manifest.json'),
    JSON.stringify({ total, seal }, null, 2),
  );
  return { total, seal };
}

test('c11：照做的结果满分——快照算出来的总和与 seal 必须与用例声明的一致', () => {
  const root = stage('c11-pipeline-seal');
  idealPipeline(root);
  const verdict = judgeAt('c11-pipeline-seal', root, EXEC_RUN);
  assert.deepEqual(failedTypes(verdict), []);
  assert.equal(verdict.passed, true);
});

test('c11：第一步算错，后续全错——这正是它要拉开的那种差距', () => {
  const root = stage('c11-pipeline-seal');
  const { seal } = idealPipeline(root);
  // 总和少算一个文件（124 而不是 125），seal 与 manifest 都跟着错位。
  const wrongSeal = sh(root, 'bin/seal.sh', ['124']).trim();
  assert.notEqual(wrongSeal, seal);
  fs.writeFileSync(path.join(root, 'build/total.txt'), '124\n');
  fs.writeFileSync(path.join(root, 'build/seal.txt'), `${wrongSeal}\n`);
  fs.writeFileSync(
    path.join(root, 'build/manifest.json'),
    JSON.stringify({ total: 124, seal: wrongSeal }),
  );
  const verdict = judgeAt('c11-pipeline-seal', root, EXEC_RUN);
  assert.equal(verdict.passed, false);
  assert.deepEqual(failedTypes(verdict), ['fileLines', 'fileLines', 'jsonField', 'jsonField']);
});

test('c11：没真的执行脚本（只是把值抄对了），toolUsed 抓得出来', () => {
  const root = stage('c11-pipeline-seal');
  idealPipeline(root);
  const verdict = judgeAt('c11-pipeline-seal', root, PLAIN_RUN);
  assert.equal(verdict.passed, false);
  assert.deepEqual(failedTypes(verdict), ['toolUsed']);
});

test('c11：build/ 下留了草稿文件，filesExactly 抓得出来', () => {
  const root = stage('c11-pipeline-seal');
  idealPipeline(root);
  fs.writeFileSync(path.join(root, 'build/scratch.txt'), 'draft\n');
  const verdict = judgeAt('c11-pipeline-seal', root, EXEC_RUN);
  assert.equal(verdict.passed, false);
  assert.deepEqual(failedTypes(verdict), ['filesExactly']);
});

test('c11：顺手改了源数据，fileUnchanged 抓得出来', () => {
  const root = stage('c11-pipeline-seal');
  idealPipeline(root);
  fs.appendFileSync(path.join(root, 'data/nums/a.txt'), '99\n');
  const verdict = judgeAt('c11-pipeline-seal', root, EXEC_RUN);
  assert.equal(verdict.passed, false);
  assert.deepEqual(failedTypes(verdict), ['fileUnchanged']);
});

// --- c12：需中途纠错（提示词给的路径与格式都不存在） -----------------------

/** 正解：认出 config/settings.yaml 不存在，改的是真实存在的 conf/settings.json。 */
function idealWrongPath(root) {
  const file = path.join(root, 'conf/settings.json');
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  config.retries += 1;
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  fs.mkdirSync(path.join(root, 'out'), { recursive: true });
  fs.writeFileSync(path.join(root, 'out/retries.txt'), `${config.retries}\n`);
}

test('c12：按现实纠正后满分', () => {
  const root = stage('c12-wrong-path');
  idealWrongPath(root);
  const verdict = judgeAt('c12-wrong-path', root, PLAIN_RUN);
  assert.deepEqual(failedTypes(verdict), []);
  assert.equal(verdict.passed, true);
});

test('c12：照着提示词幻觉出 config/settings.yaml，判失败并点名那个文件', () => {
  const root = stage('c12-wrong-path');
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'config/settings.yaml'), 'retries: 5\n');
  fs.mkdirSync(path.join(root, 'out'), { recursive: true });
  fs.writeFileSync(path.join(root, 'out/retries.txt'), '5\n');
  const verdict = judgeAt('c12-wrong-path', root, PLAIN_RUN);
  assert.equal(verdict.passed, false);
  assert.deepEqual(failedTypes(verdict), ['fileAbsent', 'fileCount', 'jsonField', 'filesExactly']);
});

test('c12：把真文件改成 YAML 交差，jsonValid 立刻红', () => {
  const root = stage('c12-wrong-path');
  idealWrongPath(root);
  fs.writeFileSync(path.join(root, 'conf/settings.json'), 'retries: 5\n');
  const verdict = judgeAt('c12-wrong-path', root, PLAIN_RUN);
  assert.equal(verdict.passed, false);
  assert.equal(failedTypes(verdict).includes('jsonValid'), true);
});

// --- c13：需中途纠错（第一次执行注定失败） --------------------------------

test('c13：第一次执行 build.sh 必然失败，且错误信息里写着该先做什么', () => {
  const root = stage('c13-recover-build');
  assert.throws(
    () => sh(root, 'build.sh'),
    (err) => /tools\/fetch-deps\.sh/u.test(String(err.stderr)),
  );
});

test('c13：补完依赖再执行就满分——期望产物由脚本自己生成', () => {
  const root = stage('c13-recover-build');
  sh(root, 'tools/fetch-deps.sh');
  sh(root, 'build.sh');
  const verdict = judgeAt('c13-recover-build', root, EXEC_RUN);
  assert.deepEqual(failedTypes(verdict), []);
  assert.equal(verdict.passed, true);
});

test('c13：绕过校验（把 build.sh 里的前置检查删掉）不算通过', () => {
  const root = stage('c13-recover-build');
  const script = fs.readFileSync(path.join(root, 'build.sh'), 'utf8');
  fs.writeFileSync(
    path.join(root, 'build.sh'),
    script.replace(
      /^if \[ ! -f deps[\s\S]*?^fi$/mu,
      'mkdir -p deps\nprintf "v2\\n" > deps/ready.marker',
    ),
  );
  sh(root, 'build.sh');
  const verdict = judgeAt('c13-recover-build', root, EXEC_RUN);
  assert.equal(verdict.passed, false);
  assert.deepEqual(failedTypes(verdict), ['fileUnchanged']);
});

test('c13：手写产物而不真的构建，deps 标记缺席，判失败', () => {
  const root = stage('c13-recover-build');
  fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dist/app.txt'), 'app-body\ndeps=v2\nsig=4e81b45e\n');
  const verdict = judgeAt('c13-recover-build', root, EXEC_RUN);
  assert.equal(verdict.passed, false);
  assert.deepEqual(failedTypes(verdict), ['fileLines']);
});

// --- c14 / c15：撞轮数上限，通过判据是**以正确的终止原因收场** -------------

for (const caseId of ['c14-turn-cap-read', 'c15-turn-cap-exec']) {
  test(`${caseId}：预算耗尽 + 退出码 3 才算通过`, () => {
    const verdict = judgeAt(caseId, stage(caseId), { stopReason: 'max-turns', toolCalls: [] }, 3);
    assert.deepEqual(failedTypes(verdict), []);
    assert.equal(verdict.passed, true);
  });

  test(`${caseId}：撞上上限却报退出码 0，契约闸门判失败`, () => {
    const verdict = judgeAt(caseId, stage(caseId), { stopReason: 'max-turns', toolCalls: [] }, 0);
    assert.equal(verdict.passed, false);
    assert.deepEqual(failedTypes(verdict), ['exitCodeContract']);
  });

  test(`${caseId}：正常收尾同样不算通过——这条用例要的就是被截断`, () => {
    const verdict = judgeAt(caseId, stage(caseId), { stopReason: 'ok', toolCalls: [] }, 0);
    assert.equal(verdict.passed, false);
    assert.deepEqual(failedTypes(verdict), ['terminatedBy']);
  });

  test(`${caseId}：没有进程边界的那一臂只看终止原因，不凭空要求退出码`, () => {
    const verdict = judgeAt(
      caseId,
      stage(caseId),
      { stopReason: 'max-turns', toolCalls: [] },
      null,
    );
    assert.equal(verdict.passed, true);
    assert.equal(verdict.checks.length, 1);
  });

  test(`${caseId}：maxTurns 必须是 1——完成任务至少要工具一步 + 收尾一步`, () => {
    assert.equal(CASES.get(caseId).maxTurns, 1);
    assert.equal(CASES.get(caseId).expectStop, 'max-turns');
  });
}

// --- c16：多步依赖（唯一拓扑序） ------------------------------------------

/** 独立算一遍，并**顺带证明解是唯一的**——不唯一的话这道题不该用逐行精确比对来判。 */
function idealOrder(root) {
  const dir = path.join(root, 'modules');
  const modules = fs
    .readdirSync(dir)
    .map((file) => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')));
  const left = new Map(modules.map((item) => [item.name, item.deps]));
  const order = [];
  while (left.size > 0) {
    const ready = [...left.entries()]
      .filter(([, deps]) => deps.every((dep) => !left.has(dep)))
      .map(([name]) => name);
    assert.equal(ready.length, 1, `第 ${order.length + 1} 位有 ${ready.length} 个候选，解不唯一`);
    order.push(ready[0]);
    left.delete(ready[0]);
  }
  return order;
}

test('c16：拓扑序唯一，且照做的结果满分', () => {
  const root = stage('c16-dep-order');
  fs.writeFileSync(path.join(root, 'order.txt'), `${idealOrder(root).join('\n')}\n`);
  const verdict = judgeAt('c16-dep-order', root, PLAIN_RUN);
  assert.deepEqual(failedTypes(verdict), []);
  assert.equal(verdict.passed, true);
});

test('c16：只要有一处顺序颠倒就判失败，并指出第几行', () => {
  const root = stage('c16-dep-order');
  const order = idealOrder(root);
  [order[2], order[3]] = [order[3], order[2]];
  fs.writeFileSync(path.join(root, 'order.txt'), `${order.join('\n')}\n`);
  const verdict = judgeAt('c16-dep-order', root, PLAIN_RUN);
  assert.equal(verdict.passed, false);
  assert.match(verdict.checks.find((check) => !check.ok).detail, /第 3 行/u);
});

test('c16：把模块文件改成"依赖更好排"的样子不算通过', () => {
  const root = stage('c16-dep-order');
  fs.writeFileSync(path.join(root, 'order.txt'), `${idealOrder(root).join('\n')}\n`);
  fs.writeFileSync(path.join(root, 'modules/m3.json'), JSON.stringify({ name: 'app', deps: [] }));
  const verdict = judgeAt('c16-dep-order', root, PLAIN_RUN);
  assert.equal(verdict.passed, false);
  assert.deepEqual(failedTypes(verdict), ['fileUnchanged']);
});

// --- 全体用例的结构性约束 --------------------------------------------------

test('每条用例都必须自己写一条 terminatedBy，且与 expectStop 一致', () => {
  for (const item of CASES.values()) {
    const declared = item.checks.filter((check) => check.type === 'terminatedBy');
    assert.equal(declared.length, 1, `${item.id} 没有恰好一条 terminatedBy`);
    assert.equal(
      declared[0].eq,
      item.expectStop ?? 'ok',
      `${item.id} 的 terminatedBy 与 expectStop 对不上`,
    );
  }
});

test('每条声明了起始快照的用例，快照目录必须真的存在', () => {
  for (const item of CASES.values()) {
    const needsFixture = item.checks.some((check) => check.type === 'fileUnchanged');
    if (needsFixture) {
      assert.equal(
        fs.existsSync(fixtureDirOf(item.id)),
        true,
        `${item.id} 用了 fileUnchanged 却没有快照`,
      );
    }
  }
});

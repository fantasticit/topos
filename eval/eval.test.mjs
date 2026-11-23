import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCodex, parseTopos, runtimeConfig } from './lib/engines.mjs';
import { runTrial, schedule, validateSuite } from './lib/experiment.mjs';
import { grade } from './lib/grade.mjs';
import { runProcess } from './lib/process.mjs';
import { pairedDifference, quantile } from './lib/statistics.mjs';
import { prepareWorkspace } from './lib/workspace.mjs';
import cases from './suites/deep.mjs';

const fixture = (task) =>
  fileURLToPath(new URL(task.fixture, new URL('./suites/deep.mjs', import.meta.url)));
const jsonl = (...values) => values.map((value) => JSON.stringify(value)).join('\n');

test('题库中的每道题都能使起始实现验收失败', async () => {
  for (const task of validateSuite(cases)) {
    const checks = await grade(fixture(task), task.stages[0].probes);
    assert.ok(
      checks.some((check) => !check.passed),
      task.id,
    );
  }
  assert.throws(() => validateSuite([cases[0], cases[0]]), /重复/);
});

test('验收保留产物内容约束，并隔离探针副作用', async () => {
  const workspace = await prepareWorkspace(fixture(cases[0]));
  try {
    await fs.writeFile(
      path.join(workspace.files, 'cli.mjs'),
      `
      import { existsSync, readFileSync, writeFileSync } from 'node:fs';
      const value = JSON.parse(readFileSync(0, 'utf8'));
      console.log(JSON.stringify({ clean: !existsSync('probe.csv') }));
      writeFileSync('probe.csv', value.body);
    `,
    );
    const probe = {
      name: 'artifact',
      input: { body: '内容\n' },
      expected: { clean: true },
      files: { 'probe.csv': '内容\n' },
    };
    const result = await grade(workspace.files, [
      probe,
      { ...probe, files: { 'probe.csv': '仿造\n' } },
      probe,
    ]);
    assert.deepEqual(
      result.map((check) => check.passed),
      [true, false, true],
    );
    assert.equal(result[1].reason, 'wrong-artifact');
    await assert.rejects(fs.access(path.join(workspace.files, 'probe.csv')), { code: 'ENOENT' });
  } finally {
    await workspace.clean();
  }
});

test('同一会话续跑，第二阶段仍验第一阶段的行为', async () => {
  const task = {
    id: 'cross-turn',
    category: '测试',
    fixture: fixture(cases[0]),
    stages: [
      { prompt: '先增加一', probes: [{ name: '增量', input: 7, expected: 8 }] },
      { prompt: '再支持新输入', probes: [{ name: '对象', input: { n: 9 }, expected: 10 }] },
    ],
  };
  const result = await runTrial({
    task,
    engine: 'topos',
    repeat: 1,
    timeoutMs: 1000,
    execute: async ({ workspace, sessionId }) => {
      const code = sessionId === undefined ? 'value + 1' : 'value.n + 1';
      await fs.writeFile(
        path.join(workspace.files, 'cli.mjs'),
        `
        import { readFileSync } from 'node:fs';
        const value = JSON.parse(readFileSync(0, 'utf8'));
        console.log(JSON.stringify(${code}));
      `,
      );
      return { sessionId: 'session', exitCode: 0, terminal: 'ok', wallMs: 10 };
    },
  });
  assert.deepEqual(
    result.stages.map((stage) => stage.passed),
    [true, false],
  );
  assert.equal(result.passed, false);
  assert.equal(result.stages[1].checks[0].reason, 'wrong-result');
});

test('只把完整终态和真实进程退出同时成功的阶段视为通过', async () => {
  const task = { ...cases[0], fixture: fixture(cases[0]) };
  const result = await runTrial({
    task,
    engine: 'codex',
    repeat: 1,
    timeoutMs: 1000,
    execute: async () => ({ terminal: 'ok', exitCode: 1, wallMs: 5 }),
  });
  assert.equal(result.passed, false);
  assert.equal(result.stages.length, 1);
  assert.equal(result.stages[0].status, 'agent-error');
});

test('驱动解析真实帧、工具失败、缓存用量及终态错误', () => {
  const frame = (event) => ({ kind: 'event', event });
  const topos = parseTopos(
    jsonl(
      frame({ type: 'run.started', sessionId: 'local' }),
      frame({ type: 'tool.finished', name: 'Grep', status: 'error' }),
      frame({ type: 'run.finished', status: 'error', error: { code: 'MODEL_UNKNOWN' } }),
    ),
  );
  assert.equal(topos.errorCode, 'MODEL_UNKNOWN');
  assert.equal(topos.toolFailures, 1);
  assert.deepEqual(topos.toolStats.Grep, { done: 1, failed: 1 });
  assert.equal(topos.sessionId, 'local');
  const codex = parseCodex(
    jsonl(
      { type: 'thread.started', thread_id: 'remote' },
      {
        type: 'item.completed',
        item: { type: 'command_execution', status: 'completed', exit_code: 1 },
      },
      {
        type: 'turn.completed',
        usage: { input_tokens: 10, cached_input_tokens: 5, output_tokens: 8 },
      },
    ),
  );
  assert.equal(codex.terminal, 'ok');
  assert.equal(codex.sessionId, 'remote');
  assert.equal(codex.toolFailures, 1);
  assert.equal(codex.usage.cacheReadTokens, 5);
  assert.equal(parseCodex('不完整输出').terminal, undefined);
});

test('没有端点时明确失败，实验元数据只记录模型和来源', () => {
  assert.throws(() => runtimeConfig({}), /TOPOS_MODEL_BASE_URL/);
  const result = runtimeConfig({
    TOPOS_MODEL: 'topos-model',
    EVAL_CODEX_MODEL: 'codex-model',
    TOPOS_MODEL_BASE_URL: 'http://127.0.0.1:7000/sensitive-path',
    TOPOS_MODEL_API_KEY: 'discard-me',
  });
  assert.equal(result.toposOrigin, 'http://127.0.0.1:7000');
  assert.equal(result.comparison, 'configured-stacks');
  assert.ok(!JSON.stringify(result).includes('discard-me'));
});

test('评测入口在启动引擎前拒绝未共享端点或模型不一致的配置', () => {
  const entry = fileURLToPath(new URL('./run.mjs', import.meta.url));
  const env = {
    ...process.env,
    TOPOS_MODEL: 'review-one',
    EVAL_CODEX_MODEL: 'review-two',
    TOPOS_MODEL_BASE_URL: 'https://127.0.0.1/v1',
    EVAL_CODEX_BIN: path.join(entry, 'not-an-executable'),
  };
  for (const [flags, reason] of [
    [[], /共享端点/],
    [['--meter'], /固定模型一致/],
  ]) {
    const result = spawnSync(process.execPath, [entry, '--repeat', '1', ...flags], {
      env,
      encoding: 'utf8',
      timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    assert.doesNotMatch(result.stdout, /开始|结果文件/);
  }
});

test('试验交替先后次序，统计按用例配对并排除缺臂', () => {
  const [a, b] = cases;
  assert.deepEqual(
    schedule([a, b], 2, ['topos', 'codex']).map((item) => item.engine),
    ['topos', 'codex', 'codex', 'topos', 'codex', 'topos', 'topos', 'codex'],
  );
  const trials = [
    { caseId: a.id, repeat: 1, engine: 'topos', passed: true },
    { caseId: a.id, repeat: 1, engine: 'codex', passed: false },
    { caseId: b.id, repeat: 1, engine: 'topos', passed: false },
    { caseId: b.id, repeat: 1, engine: 'codex', passed: false },
    { caseId: b.id, repeat: 2, engine: 'topos', passed: true },
  ];
  const result = pairedDifference(trials);
  assert.equal(result.matched, 2);
  assert.equal(result.difference, 0.5);
  assert.equal(result.interval, null);
  assert.equal(quantile([10, 20, 90], 0.5), 20);
});

test('外部进程不可启动时能返回，超时终止不会变成成功', async () => {
  const missing = await runProcess('/nonexistent/eval-test-binary', [], { timeoutMs: 1000 });
  assert.equal(missing.reason, 'executable-missing');
  const timeout = await runProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    timeoutMs: 100,
  });
  assert.equal(timeout.reason, 'timeout');
});

test('受信任的外置验收脚本能判定工作区产物', async () => {
  const parent = await prepareWorkspace(fixture(cases[0]));
  const child = await prepareWorkspace(fixture(cases[0]));
  try {
    const script = path.join(parent.files, 'verifier.mjs');
    await fs.writeFile(
      script,
      `
      import { readFileSync } from 'node:fs';
      process.exit(readFileSync('version.txt', 'utf8') === 'verified' ? 0 : 8);
    `,
    );
    await fs.writeFile(path.join(child.files, 'version.txt'), 'verified');
    assert.equal((await grade(child.files, [{ name: '脚本通过', script }]))[0].passed, true);
    await fs.writeFile(path.join(child.files, 'version.txt'), 'wrong');
    assert.equal(
      (await grade(child.files, [{ name: '脚本失败', script }]))[0].reason,
      'verifier-rejected',
    );
  } finally {
    await Promise.all([parent.clean(), child.clean()]);
  }
});

test('每成功一题成本包含失败支出，缺用量时不生成价格', async () => {
  const { pricesOf, successCost, usageCost } = await import('./lib/cost.mjs');
  const prices = pricesOf({ codex: { input: 2, cacheRead: 1, cacheWrite: 0, output: 4 } });
  const usage = { inputTokens: 90, cacheReadTokens: 20, outputTokens: 25 };
  const dollar = usageCost(usage, 'cache-included', prices.codex);
  assert.equal(dollar, 0.00026);
  const rows = [
    { passed: true, stages: [{ usage }] },
    { passed: false, stages: [{ usage }] },
  ];
  assert.equal(successCost(rows, 'codex', { prices }), 2 * dollar);
  rows[1].stages[0].usage = null;
  assert.equal(successCost(rows, 'codex', { prices }), null);
});

test('同一上游的 Chat Completions 和 Responses 用量按相同口径合并', async () => {
  const { usageOf } = await import('./lib/meter.mjs');
  const chat = {
    usage: {
      prompt_tokens: 1160,
      completion_tokens: 40,
      prompt_tokens_details: { cached_tokens: 1024 },
    },
  };
  const responses = {
    response: {
      usage: {
        input_tokens: 1160,
        output_tokens: 40,
        input_tokens_details: { cached_tokens: 1024 },
      },
    },
  };
  assert.deepEqual(usageOf(chat, 'chat/completions'), usageOf(responses, 'responses'));
  assert.equal(usageOf({ response: { model: 'example' } }, 'responses'), undefined);
});

test('仓库失败归因保留测试证据并区分工具动作和运行终态', async () => {
  const { failureOf } = await import('./repo/report.mjs');
  const task = { pass_tests: ['tests/branch.py::test_old'] };
  const entry = (status, failedTest, tools = 1) => ({
    passed: false,
    stages: [
      {
        status,
        tools,
        passed: false,
        checks: [
          { passed: false, reason: 'behavior-failure', evidence: { failedTests: [failedTest] } },
        ],
      },
    ],
  });
  assert.deepEqual(failureOf(entry('timeout', 'tests/branch.py::test_new'), task), {
    label: '预算耗尽',
    details: ['tests/branch.py::test_new'],
  });
  assert.equal(
    failureOf(entry('ok', 'tests/branch.py::test_old - AssertionError'), task).label,
    '引入回归',
  );
  assert.equal(
    failureOf(entry('ok', 'tests/branch.py::test_new - AssertionError'), task).label,
    '目标行为未修复',
  );
  assert.equal(
    failureOf(entry('ok', 'tests/branch.py::test_new - AssertionError', 0), task).label,
    '无已完成工具动作即结束',
  );
  const requests = [
    { httpStatus: 400, error: 'context_length_exceeded' },
    { httpStatus: 400, error: 'context_length_exceeded' },
  ];
  const overflow = {
    ...entry('timeout', 'tests/branch.py::test_new'),
    billing: { requests },
  };
  assert.deepEqual(failureOf(overflow, task), {
    label: '模型上下文超限',
    details: ['上游拒绝 2 次', '目标行为未修复', 'tests/branch.py::test_new'],
  });
  requests.push({ httpStatus: 200 });
  assert.equal(failureOf(overflow, task).label, '预算耗尽');
});

test('评测墙钟单独记录共享计量队列时间，Agent 活动预算从墙钟中扣除它', async () => {
  const before = performance.now();
  const result = await runProcess(process.execPath, ['-e', 'process.stdout.write("done")'], {
    timeoutMs: 20,
    excludedMs: () => performance.now() - before,
  });
  assert.equal(result.reason, undefined);
  assert.equal(result.stdout, 'done');
  assert.ok(result.queueMs >= 0);
});

test('流式采集跨过累计输出和超大单帧，保留后续终态', async () => {
  const lines = [];
  const script = [
    "process.stderr.write('x'.repeat(9 * 1024 * 1024));",
    "process.stdout.write('x'.repeat(9 * 1024 * 1024) + '\\n');",
    "process.stdout.write('第一行\\n最后一行');",
  ].join('\n');
  const result = await runProcess(process.execPath, ['-e', script], {
    onStdoutLine: (line) => lines.push(line),
  });
  assert.equal(result.reason, undefined);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, '');
  assert.equal(result.stdoutSkippedLines, 1);
  assert.deepEqual(lines, ['第一行', '最后一行']);
});

test('计量队列会重试上游 429，并保留原始拒绝次数和成功用量', async () => {
  const { startMeter } = await import('./lib/meter.mjs');
  const { request } = await import('node:http');
  const fetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) {
      return new Response('{}', { status: 429, headers: { 'retry-after-ms': '5' } });
    }
    return Response.json({
      model: 'fixed',
      usage: { prompt_tokens: 4, completion_tokens: 2 },
    });
  };
  const meter = await startMeter({
    upstream: 'https://127.0.0.1',
    apiKey: 'test',
    model: 'fixed',
    paceTpm: 500000,
  });
  try {
    const trial = meter.trial();
    const status = await new Promise((resolve, reject) => {
      const child = request(`${trial.url}/chat/completions`, { method: 'POST' }, (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      });
      child.on('error', reject);
      child.end(JSON.stringify({ model: 'fixed' }));
    });
    const result = trial.finish();
    assert.equal(status, 200);
    assert.equal(calls, 2);
    assert.equal(result.requests[0].rateLimits, 1);
    assert.equal(result.requests[0].usage.inputTokens, 4);
    assert.equal(result.unknown, 0);
  } finally {
    globalThis.fetch = fetch;
    await meter.close();
  }
});

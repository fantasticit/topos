import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { usageCost } from '../lib/cost.mjs';
import { pairedDifference, quantile } from '../lib/statistics.mjs';

const engines = ['topos', 'codex'];
const esc = (value) =>
  String(value)
    .replaceAll('|', '\\|')
    .replace(/[\r\n]+/g, ' ');
const seconds = (value) => (value === null ? '—' : (value / 1000).toFixed(1));
const dollar = (amount) => `$${amount.toFixed(4)}`;
const percent = (value) => (value === null ? '—' : `${(100 * value).toFixed(1)} pp`);
function verdict(a, b) {
  if (a === b) {
    return '平';
  }
  return a > b ? 'Topos' : 'Codex';
}

const trialKey = ({ engine, repeat, caseId }) => `${caseId}:${engine}:${repeat}`;
const activeMs = ({ wallMs, queueMs }) => Math.max(0, wallMs - (queueMs ?? 0));

function verifiedCost(trial, meta) {
  const bill = trial.billing;
  if (!bill) {
    return { known: 0, unknown: 1 };
  }
  return {
    known: bill.requests.reduce(
      (sum, request) =>
        sum + (usageCost(request.usage, 'cache-included', meta.prices?.[trial.engine]) ?? 0),
      0,
    ),
    unknown:
      bill.unknown +
      bill.requests.filter(
        (request) =>
          request.usage &&
          usageCost(request.usage, 'cache-included', meta.prices?.[trial.engine]) === null,
      ).length,
  };
}

function totals(rows, meta) {
  const costs = rows.map((trial) => verifiedCost(trial, meta));
  const durations = rows.map(({ wallMs }) => wallMs);
  const active = rows.map(activeMs);
  return {
    won: rows.filter(({ passed }) => passed).length,
    count: rows.length,
    cost: costs.reduce((sum, cost) => sum + cost.known, 0),
    missing: costs.reduce((sum, cost) => sum + cost.unknown, 0),
    p50: quantile(durations, 0.5),
    p95: quantile(durations, 0.95),
    activeP50: quantile(active, 0.5),
  };
}

function renderCost(cost, missing) {
  return missing > 0 ? `≥${dollar(cost)} (${missing} 笔缺账)` : dollar(cost);
}

function testId(text) {
  const django = text.match(/^(\w+) \(([\w.]+)\)$/);
  if (django) {
    return django[2].endsWith(`.${django[1]}`) ? django[2] : `${django[2]}.${django[1]}`;
  }
  return text.split(' - ')[0];
}

function graderFailure(check, task) {
  const evidence = check?.evidence;
  const errors = evidence?.failedTests ?? [];
  const labels = errors.map(testId);
  if (labels.some((id) => task.pass_tests.includes(id))) {
    return { label: '引入回归', details: errors };
  }
  if (check?.reason === 'behavior-failure') {
    return { label: '目标行为未修复', details: errors };
  }
  if (check?.reason === 'test-error') {
    return { label: '验收执行错误', details: errors.length ? errors : ['验收未返回失败测试名'] };
  }
  if (check?.reason === 'test-patch-conflict') {
    return { label: '修改与独立验收冲突', details: errors };
  }
  return { label: '验收未通过', details: [...errors, check?.reason ?? 'unknown'] };
}

function modelRejection(terminal, tools, upstream) {
  if (terminal === 'ok') {
    return null;
  }
  const last = upstream.at(-1);
  if (last?.error === 'context_length_exceeded') {
    const contextErrors = upstream.filter((request) => request.error === last.error);
    return {
      label: '模型上下文超限',
      details: [`上游拒绝 ${contextErrors.length} 次`],
    };
  }
  if (last?.httpStatus === 429) {
    return { label: '上游限流耗尽重试', details: [] };
  }
  if (last && [400, 401, 403, 404].includes(last.httpStatus) && tools === 0) {
    return {
      label: '模型请求被拒绝',
      details: [`HTTP ${last.httpStatus} ${last.error ?? ''}`],
    };
  }
  return null;
}

export function failureOf(trial, task) {
  if (trial.passed) {
    return null;
  }
  const stage = trial.stages.find((one) => !one.passed);
  const checks = stage?.checks.filter((check) => !check.passed) ?? [];
  const passedChecks = (stage?.checks.length ?? 0) > 0 && checks.length === 0;
  const terminal = stage?.status ?? 'no-stage';
  const upstream = trial.billing?.requests ?? [];
  const rejection = modelRejection(terminal, stage?.tools ?? 0, upstream);
  if (rejection) {
    const findings = checks.map((check) => graderFailure(check, task));
    return {
      ...rejection,
      details: [
        ...rejection.details,
        ...findings.flatMap(({ label, details }) => [label, ...details]),
        ...(passedChecks ? ['产物通过独立验收'] : []),
      ],
    };
  }
  if (terminal === 'timeout') {
    return {
      label: passedChecks ? '产物通过但超时未收尾' : '预算耗尽',
      details: checks.flatMap((check) => graderFailure(check, task).details),
    };
  }
  if (terminal === 'output-limit') {
    return {
      label: '触发评测器输出上限',
      details: [
        '单条输出流超过 8 MiB',
        ...(passedChecks
          ? ['产物通过独立验收']
          : checks.flatMap((check) => graderFailure(check, task).details)),
      ],
    };
  }
  if (terminal !== 'ok') {
    return { label: '运行异常', details: [stage?.errorCode ?? terminal] };
  }
  const failure = graderFailure(checks[0], task);
  return stage.tools === 0 && failure.label === '目标行为未修复'
    ? { ...failure, label: '无已完成工具动作即结束' }
    : failure;
}

async function readRun(file) {
  const [meta, ...body] = (await fs.readFile(file, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  if (meta?.comparison !== 'shared-model-metered' || body.at(-1)?.type !== 'experiment.completed') {
    throw new Error(`实验尚未完成或缺少同模型计量 ${file}`);
  }
  return { meta, trials: body.filter((row) => row.type === 'trial') };
}

function table(manifest, trials, meta) {
  console.log('## 逐题结果\n');
  console.log(
    '| 仓库任务 | Topos 通过 | Codex 通过 | 胜负 | 墙钟中位数 Topos / Codex（秒） | 扣排队中位数 Topos / Codex（秒） | 三次 API 成本 Topos / Codex |',
  );
  console.log('| --- | ---: | ---: | --- | ---: | ---: | ---: |');
  for (const task of manifest.tasks) {
    const rows = engines.map((engine) =>
      trials.filter((trial) => trial.caseId === task.instance_id && trial.engine === engine),
    );
    const [a, b] = rows.map((group) => totals(group, meta));
    const winner = verdict(a.won, b.won);
    console.log(
      `| [${task.instance_id}](${task.issue_url}) | ${a.won}/${a.count} | ${b.won}/${b.count} | ${winner} | ${seconds(a.p50)} / ${seconds(b.p50)} | ${seconds(a.activeP50)} / ${seconds(b.activeP50)} | ${renderCost(a.cost, a.missing)} / ${renderCost(b.cost, b.missing)} |`,
    );
  }
}

function audit(trials, tasks, meta) {
  console.log('\n## 逐次结果和失败证据\n');
  console.log(
    '| 任务 / 重复 | 引擎 | 结果 | 墙钟秒 | 排队秒 | 扣排队秒 | API 成本 | 完成工具动作（失败） | 失败归因和独立测试证据 |',
  );
  console.log('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const row of trials) {
    const issue = failureOf(row, tasks.get(row.caseId));
    const billing = verifiedCost(row, meta);
    const detail = issue
      ? `${issue.label}${issue.details.length ? ` · ${issue.details.map(esc).join('、')}` : ''}`
      : '—';
    const tools = row.stages.reduce((sum, stage) => sum + (stage.tools ?? 0), 0);
    const failures = row.stages.reduce((sum, stage) => sum + (stage.toolFailures ?? 0), 0);
    console.log(
      `| ${row.caseId} #${row.repeat} | ${row.engine} | ${row.passed ? '通过' : '失败'} | ${seconds(row.wallMs)} | ${seconds(row.queueMs ?? 0)} | ${seconds(activeMs(row))} | ${renderCost(billing.known, billing.unknown)} | ${tools} (${failures}) | ${detail} |`,
    );
  }
}

function pairedOutcomes(manifest, trials, byKey) {
  const taskWins = { Topos: 0, Codex: 0, 平: 0 };
  const pairs = { both: 0, neither: 0, topos: 0, codex: 0 };
  const jointSuccess = { topos: [], codex: [] };
  for (const task of manifest.tasks) {
    const rows = trials.filter((row) => row.caseId === task.instance_id);
    const wins = engines.map(
      (engine) => rows.filter((row) => row.engine === engine && row.passed).length,
    );
    taskWins[verdict(...wins)]++;
    for (const top of rows.filter((row) => row.engine === 'topos')) {
      const codex = byKey.get(trialKey({ ...top, engine: 'codex' }));
      if (top.passed && codex.passed) {
        pairs.both++;
        jointSuccess.topos.push(activeMs(top));
        jointSuccess.codex.push(activeMs(codex));
      } else if (!top.passed && !codex.passed) {
        pairs.neither++;
      } else {
        pairs[top.passed ? 'topos' : 'codex']++;
      }
    }
  }
  console.log(
    `\n按题比较三次通过数。Topos 胜 ${taskWins.Topos} 题，Codex 胜 ${taskWins.Codex} 题，平 ${taskWins.平} 题。`,
  );
  console.log(
    `\n逐次配对中，两边都过 ${pairs.both} 次，只有 Topos 过 ${pairs.topos} 次，只有 Codex 过 ${pairs.codex} 次，两边都失败 ${pairs.neither} 次。`,
  );
  if (pairs.both > 0) {
    console.log(
      `\n两边都通过的配对中，扣排队中位耗时 Topos ${seconds(quantile(jointSuccess.topos, 0.5))} 秒、Codex ${seconds(quantile(jointSuccess.codex, 0.5))} 秒。`,
    );
  }
}

function billingTable(trials) {
  console.log('\n## 请求与费用覆盖\n');
  console.log(
    '| 引擎 | 调用次数 p50 / p95 | 已计量输入 token | 其中命中缓存 | 已计量输出 token | HTTP 429 | 缺用量请求 |',
  );
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const engine of engines) {
    const rows = trials.filter((trial) => trial.engine === engine);
    const counts = rows.map(({ billing }) => billing.requests.length);
    const requests = rows.flatMap(({ billing }) => billing.requests);
    const sum = (field) => requests.reduce((total, { usage }) => total + (usage?.[field] ?? 0), 0);
    const unknown = rows.reduce((total, { billing }) => total + billing.unknown, 0);
    const rateLimits = requests.reduce(
      (total, { httpStatus, rateLimits }) => total + (rateLimits ?? 0) + Number(httpStatus === 429),
      0,
    );
    console.log(
      `| ${engine} | ${quantile(counts, 0.5)} / ${quantile(counts, 0.95)?.toFixed(1)} | ${sum('inputTokens')} | ${sum('cacheReadTokens')} | ${sum('outputTokens')} | ${rateLimits} | ${unknown} |`,
    );
  }
}

function failureTables(trials, tasks, byKey) {
  const failureCounts = new Map();
  for (const row of trials) {
    const label = failureOf(row, tasks.get(row.caseId))?.label;
    if (label) {
      const counts = failureCounts.get(label) ?? { topos: 0, codex: 0 };
      counts[row.engine]++;
      failureCounts.set(label, counts);
    }
  }
  console.log('\n| 失败归因 | Topos | Codex |\n| --- | ---: | ---: |');
  for (const [label, counts] of failureCounts) {
    console.log(`| ${label} | ${counts.topos} | ${counts.codex} |`);
  }
  const decisive = { topos: new Map(), codex: new Map() };
  for (const row of trials) {
    if (row.passed) {
      continue;
    }
    const rival = row.engine === 'topos' ? 'codex' : 'topos';
    if (byKey.get(trialKey({ ...row, engine: rival })).passed) {
      const label = failureOf(row, tasks.get(row.caseId)).label;
      const counts = decisive[row.engine];
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }
  console.log('\n## 只有一边通过的配对\n');
  for (const engine of engines) {
    const details = [...decisive[engine]].map(([label, count]) => `${label} ${count}`);
    console.log(`- ${engine} 输在 ${details.length ? details.join('、') : '无单边失败'}`);
  }
}

async function main() {
  const [, , manifestPath, ...files] = process.argv;
  if (!manifestPath || files.length === 0) {
    throw new Error('用法 node eval/repo/report.mjs manifest.json run.jsonl [更多 run.jsonl]');
  }
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const runs = await Promise.all(files.map(readRun));
  const { meta } = runs[0];
  if (manifest.tasks.length < 30 || manifest.tasks.length > 50 || meta.repeats < 3) {
    throw new Error('正式仓库报告要求 30–50 道题，每边每题至少三次');
  }
  const fingerprint = (run) =>
    JSON.stringify([
      run.toposModel,
      run.codexModel,
      run.timeoutMs,
      run.prices,
      run.repeats,
      run.paceTpm,
      run.jobs,
      run.revision,
      run.codexVersion,
    ]);
  if (runs.some((run) => fingerprint(run.meta) !== fingerprint(meta))) {
    throw new Error('分片的模型、预算、重复次数、报价、并发限制或版本不一致');
  }
  const all = runs.flatMap((run) => run.trials);
  const tasks = new Map(manifest.tasks.map((task) => [task.instance_id, task]));
  for (const run of runs) {
    for (const { id, category, baseCommit } of run.meta.cases) {
      const task = tasks.get(id);
      if (task?.base_commit !== baseCommit || task?.repo !== category) {
        throw new Error(`清单与实测仓库提交不一致 ${id}`);
      }
    }
  }
  const byKey = new Map(all.map((row) => [trialKey(row), row]));
  const trials = manifest.tasks.flatMap((task) =>
    Array.from({ length: meta.repeats }, (_, index) =>
      engines.map((engine) =>
        byKey.get(trialKey({ caseId: task.instance_id, engine, repeat: index + 1 })),
      ),
    ).flat(),
  );
  if (
    byKey.size !== all.length ||
    trials.some((value) => value === undefined) ||
    all.length !== trials.length
  ) {
    throw new Error('结果有缺少、重复或越界的尝试，无法给出最终对照');
  }

  console.log(
    `# Topos 与 Codex 真实仓库评测\n\n同一 OpenAI API 模型 \`${meta.toposModel}\`。每题每边 ${meta.repeats} 次，每次 ${meta.timeoutMs / 1000} 秒，并发上限 ${meta.jobs}。共 ${manifest.tasks.length} 道真实仓库任务、${trials.length} 次已完成尝试。墙钟包括共享 API 调度器排队，独立验收耗时另计。Agent 预算扣除共享排队。费用为按计量与公开单价计算的 API 估算。`,
  );
  console.log(
    `\nTopos 源码提交 \`${meta.revision}\`，Codex CLI \`${meta.codexVersion}\`。试验开始于 ${meta.startedAt}。题库为 SWE-bench Verified 的本机子集，验收使用选定的上游测试。\n`,
  );
  console.log('\n## 总体\n');
  console.log(
    '| 引擎 | 通过 | 墙钟 p50 / p95（秒） | 扣排队 p50（秒） | 已计量费用 | 每成功一次（含失败支出） |',
  );
  console.log('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const engine of engines) {
    const s = totals(
      trials.filter((trial) => trial.engine === engine),
      meta,
    );
    console.log(
      `| ${engine} | ${s.won}/${s.count} | ${seconds(s.p50)} / ${seconds(s.p95)} | ${seconds(s.activeP50)} | ${renderCost(s.cost, s.missing)} | ${s.won ? renderCost(s.cost / s.won, s.missing) : '—'} |`,
    );
  }
  const paired = pairedDifference(trials);
  console.log(
    `\n配对 ${paired.matched} 次。Topos − Codex 通过率差 ${percent(paired.difference)}，任务级 95% bootstrap 区间 ${paired.interval?.map(percent).join(' 至 ') ?? '—'}。`,
  );
  const unexpected = trials
    .flatMap(({ billing }) => billing.requests)
    .filter(({ model, usage }) => (model || usage) && model !== meta.toposModel);
  if (unexpected.length) {
    throw new Error('发现已计量请求的实际模型偏离固定模型');
  }
  pairedOutcomes(manifest, trials, byKey);
  billingTable(trials);
  failureTables(trials, tasks, byKey);
  console.log('');
  table(manifest, trials, meta);
  audit(trials, tasks, meta);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

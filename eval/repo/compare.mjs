import fs from 'node:fs/promises';

import { usageCost } from '../lib/cost.mjs';
import { pairedDifference, quantile } from '../lib/statistics.mjs';
import { failureOf } from './report.mjs';

const armNames = ['before', 'after'];
const elapsed = (row) => row.wallMs - row.queueMs;
const sec = (ms) => (ms === null ? '—' : (ms / 1000).toFixed(1));
const pct = (value) => `${(100 * value).toFixed(1)}%`;
const rowKey = (id, arm, repeat) => JSON.stringify([id, arm, repeat]);
const display = (items) =>
  items.filter(Boolean).join(' · ').replaceAll('|', '\\|').replaceAll('\n', ' ');

function stats(rows, meta) {
  const model = rows.flatMap((row) => row.billing.requests);
  const price = meta.prices?.[rows[0]?.engine];
  const usd = model.reduce((sum, q) => sum + (usageCost(q.usage, 'cache-included', price) ?? 0), 0);
  const unpriced = model.filter(
    (q) => q.usage && usageCost(q.usage, 'cache-included', price) === null,
  ).length;
  return {
    pass: rows.filter(({ passed }) => passed).length,
    artifacts: rows.filter(
      ({ stages, expectedStages }) =>
        stages.length === expectedStages &&
        stages.every(({ checks }) => checks.length && checks.every((check) => check.passed)),
    ).length,
    wallP50: quantile(
      rows.map(({ wallMs }) => wallMs),
      0.5,
    ),
    activeP50: quantile(rows.map(elapsed), 0.5),
    wallP95: quantile(
      rows.map(({ wallMs }) => wallMs),
      0.95,
    ),
    unknown: rows.reduce((count, row) => count + row.billing.unknown, 0) + unpriced,
    usd,
    rateLimits: model.reduce(
      (sum, q) => sum + Number(q.httpStatus === 429) + (q.rateLimits ?? 0),
      0,
    ),
    skippedFrames: rows
      .flatMap((row) => row.stages)
      .reduce((sum, stage) => sum + (stage.stdoutSkippedLines ?? 0), 0),
  };
}

const cost = ({ usd, unknown }) =>
  `${unknown ? '≥' : ''}$${usd.toFixed(4)}${unknown ? `（${unknown} 笔缺用量）` : ''}`;

function verify(meta, body, manifest) {
  if (meta.comparison !== 'topos-before-after' || body.at(-1)?.type !== 'experiment.completed') {
    throw new Error('需要完整的 Topos 前后对照记录');
  }
  const byId = new Map(manifest.tasks.map((task) => [task.instance_id, task]));
  const trials = body.filter((entry) => entry.type === 'trial');
  const keyed = new Map(
    trials.map((entry) => [rowKey(entry.caseId, entry.engine, entry.repeat), entry]),
  );
  const entries = meta.cases.flatMap((spec) => {
    const task = byId.get(spec.id);
    if (!task || spec.baseCommit !== task.base_commit) {
      throw new Error(`任务提交与清单不一致 ${spec.id}`);
    }
    return Array.from({ length: meta.repeats }, (_, i) =>
      armNames.map((arm) => keyed.get(rowKey(spec.id, arm, i + 1))),
    ).flat();
  });
  if (
    keyed.size !== trials.length ||
    trials.length !== entries.length ||
    entries.some((row) => !row)
  ) {
    throw new Error('试验记录缺失、越界或重复');
  }
  for (const entry of entries) {
    const upstream = entry.billing.requests;
    if (upstream.some((q) => q.model && q.model !== meta.toposModel)) {
      throw new Error(`模型偏离预设 ${entry.caseId} ${entry.engine} #${entry.repeat}`);
    }
  }
  return { entries, byId };
}

function group(entries) {
  return armNames.map((arm) => entries.filter((row) => row.engine === arm));
}

function headline(meta, entries, cohorts) {
  console.log('# Topos Agent 改前改后配对复测\n');
  console.log(
    `固定模型 \`${meta.toposModel}\`，同一计量端点。共 ${meta.cases.length} 道真实任务，每题每组 ${meta.repeats} 次，总计 ${entries.length} 次。单次墙钟预算 ${meta.timeoutMs / 1000} 秒，含共享 API 排队，并发上限 ${meta.jobs}。验收独立执行，续用固定题单及同一验收器。\n`,
  );
  console.log(
    '| 组别 | 正常交付 | 独立产物通过 | 墙钟中位 / P95（秒） | 扣排队中位（秒） | API 费用 | 每次交付的 API 费用 | 429 | 略过超大帧 |',
  );
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const [index, cohort] of cohorts.entries()) {
    const result = stats(cohort, meta);
    const unit = result.pass === 0 ? '—' : cost({ ...result, usd: result.usd / result.pass });
    console.log(
      `| ${armNames[index]} | ${result.pass}/${cohort.length} | ${result.artifacts}/${cohort.length} | ${sec(result.wallP50)} / ${sec(result.wallP95)} | ${sec(result.activeP50)} | ${cost(result)} | ${unit} | ${result.rateLimits} | ${result.skippedFrames} |`,
    );
  }
  const paired = pairedDifference(
    entries.map((row) => ({ ...row, engine: row.engine === 'after' ? 'topos' : 'codex' })),
  );
  const pp = (value) => `${(100 * value).toFixed(1)} 个百分点`;
  const interval = paired.interval
    ? `，任务级 95% bootstrap 区间 ${paired.interval.map(pp).join(' 至 ')}`
    : '';
  console.log(
    `\n按 ${paired.matched} 次配对计算，改后通过率变化 ${pp(paired.difference)}${interval}。\n`,
  );
}

function diagnostics(cohorts, taskById) {
  const reasons = {};
  const measurements = cohorts.map((entries, arm) => {
    const requests = entries.flatMap((row) => row.billing.requests);
    const stages = entries.flatMap((row) => row.stages);
    for (const row of entries) {
      const issue = failureOf(row, taskById.get(row.caseId));
      if (issue) {
        const counts = (reasons[issue.label] ??= [0, 0]);
        counts[arm]++;
      }
    }
    return {
      noObservedModel: entries.filter((row) => !row.billing.requests.some((q) => q.model)).length,
      overflow: requests.filter((q) => q.error === 'context_length_exceeded').length,
      grep: stages.reduce((sum, stage) => sum + (stage.toolStats?.Grep?.done ?? 0), 0),
      grepFailed: stages.reduce((sum, stage) => sum + (stage.toolStats?.Grep?.failed ?? 0), 0),
      withoutStructuredEdits: entries.filter((row) =>
        row.stages.every((stage) => !stage.toolStats?.Edit?.done && !stage.toolStats?.Write?.done),
      ).length,
    };
  });
  console.log('## 失分与工具\n');
  console.log('| 失败原因 | 改前 | 改后 |\n| --- | ---: | ---: |');
  for (const [name, values] of Object.entries(reasons)) {
    console.log(`| ${name} | ${values[0]} | ${values[1]} |`);
  }
  for (const [index, result] of measurements.entries()) {
    console.log(
      `\n${armNames[index]} 的 Grep 失败为 ${result.grepFailed}/${result.grep}（${result.grep ? pct(result.grepFailed / result.grep) : '—'}），上游上下文超限请求 ${result.overflow} 笔，无上游模型回执的试验 ${result.noObservedModel} 次，未观察到结构化 Edit/Write 的试验 ${result.withoutStructuredEdits} 次。通过命令写文件不计入结构化 Edit/Write。`,
    );
  }
}

function perTask(meta, entries, byId) {
  console.log('\n## 逐题结果\n');
  console.log(
    '| 任务 | 改前通过 | 改后通过 | 通过数变化 | 扣排队中位（秒） | API 费用 |\n| --- | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const { id } of meta.cases) {
    const [before, after] = group(entries.filter((row) => row.caseId === id)).map((rows) =>
      stats(rows, meta),
    );
    console.log(
      `| [${id}](${byId.get(id).issue_url}) | ${before.pass}/${meta.repeats} | ${after.pass}/${meta.repeats} | ${after.pass - before.pass} | ${sec(before.activeP50)} → ${sec(after.activeP50)} | ${cost(before)} → ${cost(after)} |`,
    );
  }
}

function perAttempt(entries, byId, meta) {
  console.log('\n## 逐次结果\n');
  console.log('工具按 Read／Grep 与 Glob／Edit 与 Write／Bash 顺序展示完成数，括号为失败数。\n');
  console.log(
    '| 任务 / 次序 | 组别 | 结果 | 墙钟 / 扣排队（秒） | 成本 | 工具 | 失败证据 |\n| --- | --- | --- | ---: | ---: | ---: | --- |',
  );
  for (const row of entries) {
    const issue = failureOf(row, byId.get(row.caseId));
    console.log(
      `| ${row.caseId} #${row.repeat} | ${row.engine} | ${row.passed ? '通过' : '未过'} | ${sec(row.wallMs)} / ${sec(elapsed(row))} | ${cost(stats([row], meta))} | ${toolCounts(row)} | ${issue ? display([issue.label, ...issue.details]) : '—'} |`,
    );
  }
}

function toolCounts(row) {
  return [['Read'], ['Grep', 'Glob'], ['Edit', 'Write'], ['Bash']]
    .map((names) => {
      const uses = row.stages.flatMap((stage) =>
        names.flatMap((name) => stage.toolStats?.[name] ?? []),
      );
      const total = uses.reduce((sum, use) => sum + use.done, 0);
      const failed = uses.reduce((sum, use) => sum + use.failed, 0);
      return failed ? `${total} (${failed})` : String(total);
    })
    .join(' / ');
}

async function main() {
  const [, , manifestPath, resultPath] = process.argv;
  if (!manifestPath || !resultPath) {
    throw new Error('用法 node eval/repo/compare.mjs manifest.json before-after.jsonl');
  }
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const [meta, ...body] = (await fs.readFile(resultPath, 'utf8'))
    .trim()
    .split('\n')
    .map(JSON.parse);
  const { entries, byId } = verify(meta, body, manifest);
  const cohorts = group(entries);
  headline(meta, entries, cohorts);
  diagnostics(cohorts, byId);
  perTask(meta, entries, byId);
  perAttempt(entries, byId, meta);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

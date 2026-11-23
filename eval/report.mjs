import fs from 'node:fs/promises';
import { pairedDifference, quantile } from './lib/statistics.mjs';
import { successCost } from './lib/cost.mjs';

const format = (value) => (value === null ? '—' : String(Math.round(value)));
const rate = (n, d) => (d === 0 ? '—' : `${n}/${d} (${((100 * n) / d).toFixed(1)}%)`);
const pp = (value) => (value === null ? '—' : `${(100 * value).toFixed(1)} pp`);
const show = (value) =>
  String(value)
    .replaceAll('|', '\\|')
    .replace(/[\r\n]+/g, ' ');

function summary(trials, meta) {
  console.log(
    '| 引擎 | 完整任务通过 | 阶段通过 | 耗时 p50 / p95 (ms) | 每成功一题的估算成本 (USD) | 正常结束但产物未过 |',
  );
  console.log('| --- | --- | --- | --- | --- | --- |');
  for (const engine of ['topos', 'codex']) {
    const rows = trials.filter((trial) => trial.engine === engine);
    const wall = rows.map((trial) => trial.wallMs);
    const stages = rows.flatMap((trial) => trial.stages);
    const cost = successCost(rows, engine, meta);
    console.log(
      `| ${engine} | ${rate(rows.filter((trial) => trial.passed).length, rows.length)} | ` +
        `${rate(
          stages.filter((stage) => stage.passed).length,
          rows.reduce((n, trial) => n + trial.expectedStages, 0),
        )} | ` +
        `${format(quantile(wall, 0.5))} / ${format(quantile(wall, 0.95))} | ${cost?.toFixed(4) ?? '—'} | ${stages.filter((stage) => stage.status === 'ok' && !stage.passed).length} |`,
    );
  }
  const paired = pairedDifference(trials);
  const interval = paired.interval === null ? '—' : paired.interval.map(pp).join(' 至 ');
  console.log(
    `\n配对 ${paired.matched} 次，覆盖 ${paired.cases} 道题。Topos − Codex ${pp(paired.difference)}，任务级 bootstrap 95% 区间 ${interval}。`,
  );
}

function breakdown(trials) {
  console.log('\n| 题目 | Topos | Codex |');
  console.log('| --- | --- | --- |');
  for (const task of new Set(trials.map((trial) => trial.caseId))) {
    const cells = ['topos', 'codex'].map((engine) => {
      const rows = trials.filter((trial) => trial.caseId === task && trial.engine === engine);
      return rate(rows.filter((trial) => trial.passed).length, rows.length);
    });
    console.log(`| ${show(task)} | ${cells.join(' | ')} |`);
  }
  const failures = trials.flatMap((trial) =>
    trial.stages
      .filter((stage) => !stage.passed)
      .map((stage) => ({
        trial,
        stage,
        checks: stage.checks
          .filter((check) => !check.passed)
          .map((check) => `${check.name} (${check.reason})`),
      })),
  );
  if (failures.length) {
    console.log('\n失败与未交付阶段');
  }
  for (const { trial, stage, checks } of failures) {
    console.log(
      `- ${show(trial.caseId)} #${trial.repeat} ${trial.engine} 阶段 ${stage.index} · ${show(stage.errorCode ?? stage.status)}${checks.length ? ` · ${checks.map(show).join('、')}` : ''}`,
    );
  }
}

async function main() {
  const file = process.argv.at(-1);
  if (process.argv.length < 3 || file === '--') {
    throw new Error('用法 node eval/report.mjs 结果.jsonl');
  }
  const lines = (await fs.readFile(file, 'utf8'))
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const [meta, ...body] = lines;
  if (meta?.type !== 'experiment' || meta.schema !== 1) {
    throw new Error('结果文件版本不受支持');
  }
  console.log(
    `# Agent 对照评测\n\nTopos ${show(meta.toposModel)} · Codex ${show(meta.codexModel)} · 每阶段 ${meta.timeoutMs / 1000} 秒 · 并发 ${meta.jobs ?? 1}`,
  );
  if (body.at(-1)?.type !== 'experiment.completed') {
    console.log('\n本次实验未结束。');
  }
  const trials = body.filter((record) => record.type === 'trial');
  console.log('');
  summary(trials, meta);
  breakdown(trials);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

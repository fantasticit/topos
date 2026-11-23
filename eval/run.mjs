import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { comparisonEngines, ENGINES, runtimeConfig, TOPOS } from './lib/engines.mjs';
import { runTrial, schedule, validateSuite } from './lib/experiment.mjs';
import { runProcess } from './lib/process.mjs';
import { pricesOf } from './lib/cost.mjs';
import { startMeter } from './lib/meter.mjs';

const options = {
  suite: { type: 'string' },
  only: { type: 'string' },
  repeat: { type: 'string', default: '3' },
  timeout: { type: 'string', default: '300' },
  jobs: { type: 'string', default: '1' },
  out: { type: 'string' },
  prices: { type: 'string' },
  list: { type: 'boolean' },
  meter: { type: 'boolean' },
  resume: { type: 'boolean' },
  'pace-tpm': { type: 'string' },
  'topos-baseline': { type: 'string' },
  help: { type: 'boolean' },
};

function positive(value, label) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 86_400) {
    throw new Error(`--${label} 需要正整数`);
  }
  return number;
}

async function select(values) {
  const source = values.suite
    ? pathToFileURL(path.resolve(values.suite))
    : new URL('./suites/deep.mjs', import.meta.url);
  const suite = validateSuite((await import(source.href)).default);
  const selected =
    values.only === undefined
      ? suite
      : [...new Set(values.only.split(','))].map((id) => {
          const task = suite.find((entry) => entry.id === id);
          if (!task) {
            throw new Error(`未知用例 ${id}`);
          }
          return task;
        });
  return Promise.all(
    selected.map(async (task) => {
      const fixture = await fs.realpath(new URL(`${task.fixture}/`, source));
      const stages = await Promise.all(
        task.stages.map(async (stage) => ({
          ...stage,
          probes: await Promise.all(
            stage.probes.map(async (probe) => {
              if (probe.script === undefined) {
                await fs.access(path.join(fixture, 'cli.mjs'));
                return probe;
              }
              const script = await fs.realpath(new URL(probe.script, source));
              const relative = path.relative(fixture, script);
              if (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
                throw new Error('独立验收脚本必须位于起始工作区之外');
              }
              return { ...probe, script };
            }),
          ),
        })),
      );
      return { ...task, fixture, stages };
    }),
  );
}

async function fixtureDigest(root) {
  const hash = createHash('sha256');
  async function visit(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name, 'en'));
    for (const entry of entries) {
      if (['.git', 'node_modules'].includes(entry.name)) {
        continue;
      }
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(file);
      } else if (entry.isFile()) {
        hash.update(
          JSON.stringify([path.relative(root, file), (await fs.stat(file)).mode & 0o777]),
        );
        hash.update(
          createHash('sha256')
            .update(await fs.readFile(file))
            .digest(),
        );
      } else {
        throw new Error(`起始工作区仅支持文件和目录 ${entry.name}`);
      }
    }
  }
  await visit(root);
  return hash.digest('hex');
}

async function caseInfo(task) {
  const { id, category, fixture, stages } = task;
  const specification = await Promise.all(
    stages.map(async ({ prompt, probes }) => ({
      prompt,
      probes: await Promise.all(
        probes.map(async (probe) =>
          probe.script === undefined
            ? probe
            : {
                name: probe.name,
                scriptDigest: createHash('sha256')
                  .update(await fs.readFile(probe.script))
                  .digest('hex'),
              },
        ),
      ),
    })),
  );
  return {
    id,
    category,
    source: task.source,
    baseCommit: task.baseCommit,
    stages: stages.length,
    fixtureDigest: await fixtureDigest(fixture),
    specificationDigest: createHash('sha256').update(JSON.stringify(specification)).digest('hex'),
  };
}

function keyOf({ caseId, task, engine, repeat }) {
  return JSON.stringify([caseId ?? task.id, engine, repeat]);
}

async function buildId(entry) {
  const dir = path.dirname(await fs.realpath(entry));
  const [cli, core] = await Promise.all([
    fixtureDigest(path.resolve(dir, '../dist')),
    fixtureDigest(path.resolve(dir, '../../topos-core/dist')),
  ]);
  return { cli, core };
}

async function readPrevious(out, meta, resume) {
  if (!resume) {
    return new Set();
  }
  const content = await fs.readFile(out, 'utf8');
  if (!content.endsWith('\n')) {
    throw new Error('续跑结果文件末行不完整');
  }
  const [old, ...rows] = content
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
  if (old?.type !== 'experiment' || rows.some((row) => row.type !== 'trial')) {
    throw new Error('只能继续未结束的可识别实验');
  }
  const { startedAt: oldAt, ...oldConfig } = old;
  const { startedAt: newAt, ...newConfig } = meta;
  if (!oldAt || !newAt || JSON.stringify(oldConfig) !== JSON.stringify(newConfig)) {
    throw new Error('续跑时模型、题库、预算、报价、并发数和版本必须一致');
  }
  const completed = new Set(rows.map(keyOf));
  if (completed.size !== rows.length) {
    throw new Error('续跑结果含重复编号');
  }
  return completed;
}

async function runScheduled({
  tasks,
  repeats,
  jobs,
  timeoutMs,
  meter,
  record,
  completed,
  engines,
  pauseForQueue,
}) {
  const work = schedule(tasks, repeats, Object.keys(engines)).filter(
    (job) => !completed.has(keyOf(job)),
  );
  let next = 0;
  let failure;
  await Promise.all(
    Array.from({ length: Math.min(jobs, work.length) }, async () => {
      while (next < work.length && failure === undefined) {
        const job = work[next++];
        const meterTrial = meter?.trial();
        try {
          console.log(`开始 ${job.task.id} #${job.repeat} ${job.engine}`);
          const execute = (input) => {
            const before = meterTrial?.waitMs() ?? 0;
            return engines[job.engine]({
              ...input,
              meterUrl: meterTrial?.url,
              queueMs: meterTrial && (() => meterTrial.waitMs() - before),
              excludedMs:
                pauseForQueue && meterTrial ? () => meterTrial.waitMs() - before : undefined,
            });
          };
          const result = await runTrial({ ...job, execute, timeoutMs });
          const billing = meterTrial?.finish();
          await record({ ...result, ...(billing === undefined ? {} : { billing }) });
          console.log(
            `${result.passed ? '通过' : '未过'} ${result.caseId} #${result.repeat} ${result.engine} ${result.wallMs} ms`,
          );
        } catch (error) {
          meterTrial?.finish();
          failure = error;
        }
      }
    }),
  );
  if (failure !== undefined) {
    throw failure;
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options,
    allowPositionals: true,
  });
  if (positionals.some((arg) => arg !== '--')) {
    throw new Error('不支持位置参数');
  }
  if (values.help) {
    console.log(
      'pnpm eval --list | pnpm eval [--suite 文件] [--only ID,ID] [--repeat N] [--timeout 秒] [--jobs N] [--meter] [--topos-baseline CLI 入口] [--pace-tpm N] [--prices 文件] [--resume] [--out 文件]',
    );
    return;
  }
  const tasks = await select(values);
  if (values.list) {
    for (const task of tasks) {
      console.log(`${task.id}  ${task.category}  ${task.stages.length} 阶段`);
    }
    return;
  }
  const config = runtimeConfig();
  const cases = await Promise.all(tasks.map(caseInfo));
  const priceTable = values.prices
    ? pricesOf(JSON.parse(await fs.readFile(values.prices, 'utf8')))
    : undefined;
  const repeats = positive(values.repeat, 'repeat');
  const timeoutMs = positive(values.timeout, 'timeout') * 1000;
  const jobs = positive(values.jobs, 'jobs');
  const paceTpm = Number(values['pace-tpm'] ?? 0);
  if (!Number.isSafeInteger(paceTpm) || paceTpm < 0 || (paceTpm && !values.meter)) {
    throw new Error('--pace-tpm 需要启用 --meter 并提供正整数');
  }
  const mode = await experimentMode(values, config, priceTable);
  const out = path.resolve(
    values.out ?? path.join(os.tmpdir(), `topos-deep-eval-${Date.now()}.jsonl`),
  );
  await runExperiment({
    values,
    config,
    cases,
    repeats,
    timeoutMs,
    jobs,
    ...mode,
    out,
    tasks,
    paceTpm,
  });
}

async function experimentMode(values, config, prices) {
  const baseline = values['topos-baseline'];
  if (baseline === undefined) {
    if (values.meter && config.toposModel !== config.codexModel) {
      throw new Error('共享计量要求 Topos 和 Codex 的固定模型一致');
    }
    return { runtime: await codexRuntime(), engines: ENGINES, prices };
  }
  if (!values.meter) {
    throw new Error('Topos 前后对照需要 --meter');
  }
  const entry = path.resolve(baseline);
  return {
    runtime: await toposRuntime(entry),
    engines: comparisonEngines(entry),
    prices: prices === undefined ? undefined : { before: prices.topos, after: prices.topos },
  };
}

async function codexRuntime() {
  const codex = await runProcess(process.env.EVAL_CODEX_BIN ?? 'codex', ['--version'], {
    timeoutMs: 10_000,
  });
  if (codex.reason || codex.exitCode !== 0) {
    throw new Error('Codex CLI 不可用');
  }
  return { codexVersion: codex.stdout.trim() };
}

async function toposRuntime(baseline) {
  const [before, after] = await Promise.all([buildId(baseline), buildId(TOPOS)]);
  if (before.cli === after.cli && before.core === after.core) {
    throw new Error('Topos 两个构建完全相同');
  }
  return {
    comparison: 'topos-before-after',
    budgetIncludesQueue: true,
    contextWindowTokens: Number(process.env.TOPOS_MODEL_CONTEXT_WINDOW) || null,
    builds: { before, after },
  };
}

async function runExperiment({
  values,
  config,
  cases,
  prices,
  repeats,
  timeoutMs,
  jobs,
  runtime,
  engines,
  out,
  tasks,
  paceTpm,
}) {
  const revision = await runProcess('git', ['rev-parse', 'HEAD'], {
    cwd: new URL('..', import.meta.url),
    timeoutMs: 10_000,
  });
  const meta = {
    type: 'experiment',
    schema: 1,
    ...config,
    ...(values.meter ? { comparison: 'shared-model-metered', codexAuth: 'shared-upstream' } : {}),
    ...runtime,
    revision: revision.exitCode === 0 ? revision.stdout.trim() : null,
    repeats,
    timeoutMs,
    jobs,
    ...(paceTpm ? { paceTpm } : {}),
    cases,
    prices,
    startedAt: new Date().toISOString(),
  };
  const normalized = JSON.parse(JSON.stringify(meta));
  const completed = await readPrevious(out, normalized, values.resume);
  const file = await fs.open(out, values.resume ? 'a' : 'wx', 0o600);
  let meter;
  let writes = Promise.resolve();
  const record = (value) => {
    writes = writes.then(() => file.appendFile(`${JSON.stringify(value)}\n`));
    return writes;
  };
  console.log(`结果文件 ${out}，已有 ${completed.size} 次尝试`);
  try {
    meter = values.meter
      ? await startMeter({
          upstream: process.env.TOPOS_MODEL_BASE_URL,
          apiKey: process.env.TOPOS_MODEL_API_KEY,
          model: config.toposModel,
          paceTpm,
        })
      : undefined;
    if (!values.resume) {
      await record(meta);
    }
    await runScheduled({
      tasks,
      repeats,
      jobs,
      timeoutMs,
      meter,
      record,
      completed,
      engines,
      pauseForQueue: runtime.budgetIncludesQueue !== true,
    });
    await record({ type: 'experiment.completed' });
  } finally {
    await meter?.close();
    await file.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

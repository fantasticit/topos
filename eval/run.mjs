#!/usr/bin/env node
/**
 * 跑分器（tasks 3）。
 *
 * 它是**脚本，不是框架**：读用例 → 铺起始快照 → 起一次运行 → 消费到终态 →
 * 跑 check → 落一行结果。不引入任何评测框架——这套职责总共不到三百行，
 * 而一个框架会带来它自己的一套并发、重试与缓存语义，那三样恰好都会污染墙钟数字。
 *
 * ## 串行，不并行
 *
 * 并行会让墙钟失真（端点侧排队），而墙钟是本次要测的指标之一。
 *
 * ## 每例跑两次
 *
 * 10 条例子的样本量经不起单次抖动。两次不足以做显著性检验，也不打算做——
 * 报告只在**量级差异**上下结论，10% 以内的波动不解读（见 design 的 Risks）。
 *
 * 用法：
 *   node eval/run.mjs --engine topos --group default
 *   node eval/run.mjs --engine claude-sdk --group no-thinking --repeat 1 --only c06-run-script
 */
import fs from 'node:fs';
import path from 'node:path';

import { judgeCase } from './lib/checks.mjs';
import {
  assertSameEndpoint,
  describeEndpoint,
  loadEnvFiles,
  resolveEndpoints,
} from './lib/env.mjs';
import {
  backfillClaudeToolResults,
  factsFromClaudeMessages,
  factsFromToposFrames,
} from './lib/frames.mjs';
import { startProxy } from './lib/proxy.mjs';
import { claudeSdkAvailable, runClaudeSdk } from './lib/engines/claude-sdk.mjs';
import { runTopos } from './lib/engines/topos.mjs';
import { EVAL_ROOT, fixtureDirOf, makeRunRoot, prepareWorkspace } from './lib/workspace.mjs';

/** 端点凭证的落点。**只读、不回写**，值一个字节都不进结果文件。 */
const ENV_FILES = [
  path.resolve(EVAL_ROOT, '../packages/topos-core/.env'),
  path.resolve(EVAL_ROOT, '../apps/backend/.env'),
];

const DEFAULT_TIMEOUT_MS = 300_000;

function parseArgs(argv) {
  const args = {
    engine: 'topos',
    group: 'default',
    repeat: 2,
    only: undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === '--engine' || key === '--group' || key === '--only') {
      args[key.slice(2)] = value;
      index += 1;
    } else if (key === '--repeat') {
      args.repeat = Number(value);
      index += 1;
    } else if (key === '--timeout') {
      args.timeoutMs = Number(value) * 1000;
      index += 1;
    }
  }
  return args;
}

function loadCases() {
  return fs
    .readFileSync(path.join(EVAL_ROOT, 'cases.jsonl'), 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

/** 一条引擎的一次运行 → 归一后的事实 + 退出码。 */
async function runOnce(engine, spec) {
  if (engine === 'topos') {
    const { lines, exitCode, stderr } = await runTopos(spec);
    return { facts: factsFromToposFrames(lines), exitCode, diagnostic: stderr.slice(0, 400) };
  }
  const { messages, timedOut, failure } = await runClaudeSdk(spec);
  const facts = backfillClaudeToolResults(messages, factsFromClaudeMessages(messages));
  if (timedOut) {
    facts.stopReason = 'timeout';
  }
  return {
    facts,
    // 这条臂没有进程边界，因此没有真正的退出码。**如实写 `null`**，
    // 而不是从结局反推一个——反推出来的码会让人以为它与 Topos 那边同源。
    exitCode: null,
    diagnostic: (failure ?? '').slice(0, 400),
  };
}

/** 一臂用哪个端点。方言不同是结构性的（见 `env.mjs`），组则决定推理预算。 */
function armOf(engine, endpoints) {
  const endpoint = engine === 'topos' ? endpoints.topos : endpoints.claude;
  if (endpoint === undefined) {
    throw new Error(`引擎 ${engine} 没有可用端点：缺 ANTHROPIC_BASE_URL 或 ANTHROPIC_API_KEY`);
  }
  return { name: engine, endpoint };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = loadEnvFiles(ENV_FILES);
  const endpoints = resolveEndpoints(env);

  if (args.engine === 'claude-sdk' && !claudeSdkAvailable()) {
    throw new Error(
      '这一臂缺席：找不到 @anthropic-ai/claude-agent-sdk（预期在 apps/backend 的依赖树里）',
    );
  }

  // 一致性断言（spec「控制变量的环境一致性断言」）：**在任何模型调用之前**落定。
  const arms = [
    armOf('topos', endpoints),
    ...(endpoints.claude === undefined ? [] : [armOf('claude-sdk', endpoints)]),
  ];
  const shared = assertSameEndpoint(arms);
  const arm = armOf(args.engine, endpoints);

  const proxy =
    args.group === 'default'
      ? undefined
      : await startProxy({ upstream: new URL(arm.endpoint.baseUrl).origin, mode: args.group });
  const endpoint =
    proxy === undefined
      ? arm.endpoint
      : { ...arm.endpoint, baseUrl: proxy.origin + new URL(arm.endpoint.baseUrl).pathname };

  const stamp = Date.now();
  const runRoot = makeRunRoot(stamp);
  const outFile = path.join(EVAL_ROOT, 'results', `${args.engine}-${args.group}-${stamp}.jsonl`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  // `--only` 收逗号分隔的一组 id：加难之后常常只想重跑「新加的那几条」，
  // 而分六次调用会把六份结果文件散开，报告那边又得手动合。
  const only = args.only === undefined ? undefined : new Set(args.only.split(','));
  const cases = loadCases().filter((item) => only === undefined || only.has(item.id));
  if (only !== undefined && cases.length !== only.size) {
    throw new Error(
      `--only 里有 cases.jsonl 里不存在的 id：${[...only].filter((id) => !cases.some((item) => item.id === id)).join('、')}`,
    );
  }
  console.log(`引擎 ${args.engine} · 组 ${args.group} · 端点 ${describeEndpoint(arm.endpoint)}`);
  console.log(
    `一致性断言通过：主机 ${shared.host}、模型 ${shared.model}（方言 ${arm.endpoint.dialect}）`,
  );
  console.log(`用例 ${cases.length} 条 × ${args.repeat} 次 → ${path.relative(EVAL_ROOT, outFile)}`);

  try {
    for (const item of cases) {
      for (let repeat = 1; repeat <= args.repeat; repeat += 1) {
        const record = await runCase(item, {
          args,
          engine: args.engine,
          endpoint,
          runRoot,
          repeat,
        });
        fs.appendFileSync(outFile, `${JSON.stringify(record)}\n`);
        console.log(describeRecord(record, repeat));
      }
    }
  } finally {
    await proxy?.close();
  }
  console.log(`结果已写入 ${outFile}`);
}

/** 一行进度。失败时**必须带上失败的那几条 check**，否则要翻结果文件才知道输在哪。 */
function describeRecord(record, repeat) {
  const head = `  ${record.passed ? '通过' : '未过'}  ${record.caseId} #${repeat}`;
  const body = `${record.stopReason} · ${record.turns} 轮 · ${record.wallMs}ms`;
  const cost = `入 ${record.inputTokens} / 出 ${record.outputTokens} · 思考 ${record.thinkingChars} 字`;
  const why = record.passed ? '' : `  ← ${record.failed.join('；')}`;
  return `${head}  ${body} · ${cost}${why}`;
}

async function runCase(item, ctx) {
  const workspace = prepareWorkspace(
    ctx.runRoot,
    item.id,
    `${ctx.engine}-${ctx.args.group}-${ctx.repeat}`,
  );
  const spec = {
    prompt: item.prompt,
    workspace,
    endpoint: ctx.endpoint,
    maxTurns: item.maxTurns ?? 12,
    timeoutMs: ctx.args.timeoutMs,
  };
  const startedAt = Date.now();
  const { facts, exitCode, diagnostic } = await runOnce(ctx.engine, spec);
  const wallMs = Date.now() - startedAt;
  const { checks, passed } = judgeCase(item, {
    root: workspace.files,
    run: facts,
    // 起始快照的落点。`fileUnchanged` 拿它当"原样"的唯一真相，
    // 因此这里必须与 `prepareWorkspace` 铺进去的是同一棵树。
    fixture: fixtureDirOf(item.id),
    exitCode,
  });
  return {
    caseId: item.id,
    form: item.form,
    expectStop: item.expectStop ?? 'ok',
    engine: ctx.engine,
    group: ctx.args.group,
    repeat: ctx.repeat,
    startedAt: new Date(startedAt).toISOString(),
    wallMs,
    passed,
    stopReason: facts.stopReason,
    exitCode,
    turns: facts.turns,
    inputTokens: facts.inputTokens,
    outputTokens: facts.outputTokens,
    cacheReadTokens: facts.cacheReadTokens,
    cacheWriteTokens: facts.cacheWriteTokens,
    thinkingChars: facts.thinkingChars,
    thinkingMs: facts.thinkingMs,
    toolCalls: facts.toolCalls.length,
    toolClasses: facts.toolCalls.map((call) => call.class),
    checks,
    failed: checks.filter((check) => !check.ok).map((check) => `${check.type}: ${check.detail}`),
    diagnostic,
    workspace: path.relative(ctx.runRoot, workspace.files),
  };
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

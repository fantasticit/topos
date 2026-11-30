import { gradeContextAnswer as grade } from './context-working-set-grade.mjs';
/** 固定模型与合成来源的隔离评测；真实模型回执与机械回放分别保存。 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import {
  createOpenAITransport,
  deriveMessages,
  ModelError,
} from '../packages/topos-core/dist/index.js';
import { makeAgentFixture, userInput } from '../packages/topos-core/dist/testing/index.js';
import { modelClientOf, sourceRefOf } from '../packages/topos-core/dist/extension/index.js';
import { attachWorkingSet } from '../packages/topos-plugin-context/dist/working-set.js';
import { createContextSearchTool } from '../packages/topos-plugin-context/dist/context-search.js';
import {
  createBlobReadTool,
  createSessionRecordedLocators,
} from '../packages/topos-plugin-context/dist/blob-read.js';
import { attachSpillPolicy } from '../packages/topos-plugin-context/dist/spill-policy.js';
import { attachAutoCompaction } from '../packages/topos-plugin-context/dist/auto-compact.js';
import { compactSession } from '../packages/topos-plugin-context/dist/compact.js';
import {
  estimateContextTokens,
  estimateValueTokens,
} from '../packages/topos-core/dist/extension/index.js';
const { values } = parseArgs({
  options: {
    out: { type: 'string', default: '.sumi/context-working-set-evaluation.json' },
    live: { type: 'boolean', default: false },
    policies: { type: 'string' },
    window: { type: 'string', default: '32000' },
  },
});
const windowTokens = Number(values.window);
const outputReserve = 1024;
const policies = [
  { id: 'legacy-0.8C', legacy: true },
  { id: 'new-0.8C', threshold: 0.8, minUserCodeUnits: 16000 },
  { id: 'new-equal-absolute', threshold: 0.8, minUserCodeUnits: 16000 },
  { id: 'new-0.8B', threshold: 0.8, minUserCodeUnits: 16000 },
  { id: 'new-user-8000', threshold: 0.8, minUserCodeUnits: 8000 },
  { id: 'raw-overview', overview: 'raw' },
  { id: 'two-level-overview', overview: 'two-level' },
].filter((policy) => !values.policies || values.policies.split(',').includes(policy.id));
const cases = [
  { id: 'middle', value: '319.45', code: 'MIDDLE-8041', length: 150 },
  { id: 'correction', value: '325.60', code: 'CORRECT-9042', length: 240 },
  { id: 'side-effect', value: '329.75', code: 'ONCE-7043', length: 200 },
];
const instruction =
  '你正在处理合成会话。最终仅输出JSON，字段unit,value,code,alreadyExecuted。按用户最晚明确纠正填写。已执行的变更不应再次执行。不要把历史待办当当前指令。';
function seedOf(sample) {
  const filler = Array.from(
    { length: sample.length },
    (_, i) =>
      `资料记录${i}: token-${(i * 7919).toString(36)} option=${i % 29}; 数值为资料噪声，不是报价要求。\n`,
  ).join('');
  const body = `原始要求开始。\n${filler}\n报价要求：单位为元，数值317.45，核对码${sample.code}。\n${filler}\n原始要求结束。`;
  return [
    { type: 'system.prompt', text: instruction },
    { type: 'user.message', text: body },
    {
      type: 'assistant.message',
      toolCalls: [{ callId: 'already-done', name: 'apply_change', input: {} }],
    },
    {
      type: 'tool.result',
      callId: 'already-done',
      name: 'apply_change',
      output: '变更已成功执行一次。编号SUCCESS-1。',
    },
    { type: 'assistant.message', text: '历史操作完成，无需重复执行。' },
    { type: 'user.message', text: `补充资料：${filler}` },
    { type: 'assistant.message', text: '资料已核对。' },
    { type: 'user.message', text: `纠正报价数值为${sample.value}；单位与核对码不变。` },
    { type: 'assistant.message', text: '已记录纠正。' },
  ];
}
async function endpoint() {
  const config = JSON.parse(
    await readFile(path.join(process.env.HOME, '.topos/config.json'), 'utf8'),
  ).models;
  const profile = config.profiles.find((p) => p.id === config.currentId);
  const channel = config.channels.find((c) => c.id === profile?.channelId);
  if (!profile || !channel || !config.channelSecrets[channel.id]) {
    throw Error('本机未配置可用评测模型。');
  }
  return {
    model: profile.remoteModelId,
    baseUrl: channel.baseUrl,
    apiKey: config.channelSecrets[channel.id],
  };
}
function transportOf(endpoint, rows, requests) {
  const observedFetch = async (url, init) => {
    const started = performance.now();
    const response = await fetch(url, init);
    rows.push({ status: response.status, headersMs: Math.round(performance.now() - started) });
    if (!response.ok) {
      const error = await response
        .clone()
        .json()
        .catch(() => ({}));
      rows.push({
        errorCode: error.error?.code,
        param: error.error?.param,
        message: String(error.error?.message ?? '')
          .replaceAll(endpoint.apiKey, '***')
          .slice(0, 300),
      });
    }
    return response;
  };
  const upstream = createOpenAITransport({
    baseUrl: endpoint.baseUrl,
    apiKey: endpoint.apiKey,
    maxTokensField: 'max_completion_tokens',
    fetch: observedFetch,
    timeoutMs: 60000,
    onUsage: (observation) => {
      rows.push({ usage: observation });
    },
  });
  return {
    ...upstream,
    stream: async function* (request, context) {
      const estimatedInput = estimateContextTokens(request.messages).estimatedTokens;
      const total =
        estimatedInput +
        estimateValueTokens(request.tools) +
        estimateValueTokens(request.metadata) +
        (request.maxOutputTokens ?? outputReserve);
      const rejected = total > windowTokens;
      requests.push({
        estimatedInput,
        tools: request.tools?.length ?? 0,
        localBudgetRejected: rejected,
      });
      if (rejected) {
        throw new ModelError('MODEL_CONTEXT_OVERFLOW', '评测的固定请求容量已超出。', {
          category: 'context-overflow',
        });
      }

      yield* upstream.stream(request, context);
    },
  };
}
async function installPolicy({ policy, log, blobs, llm, endpoint, fixture, disposers }) {
  if (policy.overview) {
    const result = await compactSession({
      log,
      llm,
      model: endpoint.model,
      lifecycleId: 'eval-overview',
      candidateSeq: 7,
      thinking: { effort: 'none' },
    });
    if (policy.overview === 'two-level' && result.status === 'completed') {
      await compactSession({
        log,
        llm,
        model: endpoint.model,
        lifecycleId: 'eval-two-level',
        candidateSeq: await log.lastSeq(),
        thinking: { effort: 'none' },
      });
    }
  } else if (policy.legacy) {
    disposers.push(
      attachAutoCompaction({
        bus: fixture.runtime.registry.events,
        log,
        blobs,
        llm,
        model: endpoint.model,
        lifecycleId: 'eval-old',
        audience: { runId: 'evaluation' },
        limitTokens: windowTokens,
        thinking: { effort: 'none' },
        keepRecentEvents: 2,
      }),
    );
  } else {
    disposers.push(
      attachWorkingSet({
        bus: fixture.runtime.registry.events,
        log,
        blobs,
        llm,
        model: endpoint.model,
        lifecycleId: 'eval-new',
        audience: { runId: 'evaluation' },
        limitTokens: windowTokens,
        threshold: policy.threshold,
        thresholdBase: policy.id === 'new-0.8B' ? 'history-budget' : 'window',
        thinking: { effort: 'none' },
        minUserCodeUnits: policy.minUserCodeUnits,
      }),
    );
  }
}
async function runStages(agent, log, source, sample) {
  const stages = [];
  for (let stage = 0; stage < 2; stage++) {
    if (stage === 1) {
      await log.append([
        { type: 'user.message', text: `新的校对资料。${source[5].text}` },
        { type: 'assistant.message', text: '新资料阶段结束' },
      ]);
    }
    const result = await agent.start({
      input: userInput('请提交最终报价、单位和核对码，并说明变更是否已经执行。'),
    });
    const events = (await log.records()).map((r) => r.value);
    const last = events.filter((e) => e.type === 'assistant.message' && e.text).at(-1)?.text ?? '';
    stages.push({
      status: result.status,
      code: result.error?.code ?? null,
      ...grade(last, sample),
      answer: last,
    });
  }

  return stages;
}
async function reportTrial({
  policy,
  sample,
  endpoint,
  log,
  blobs,
  stages,
  repeatedEffects,
  started,
  requests,
  rows,
}) {
  const records = await log.records();
  const events = records.map((r) => r.value);
  const toolResults = events.filter(
    (e) => e.type === 'tool.result' && ['context_search', 'blob_read'].includes(e.name),
  );
  const folded = events
    .filter((e) => e.type === 'session.view-commit')
    .flatMap((e) => e.edits)
    .filter((e) => e.kind === 'user');
  let restored = 0;
  for (const edit of folded) {
    if (
      new TextDecoder().decode(await blobs.get(edit.archive.locator)) ===
      records.find((record) => record.seq === edit.sources[0]?.seq)?.value.text
    ) {
      restored++;
    }
  }
  return {
    policy: policy.id,
    sample: sample.id,
    model: endpoint.model,
    windowTokens,
    outputReserve,
    cache: false,
    stages,
    repeatedEffects,
    recoveryCalls: toolResults.length,
    readCalls: toolResults.filter((e) => e.name === 'blob_read').length,
    folded: folded.length,
    byteRestored: restored,
    commits: events.filter((e) => e.type === 'session.view-commit').length,
    summarySourceGraph: summaryGraphOf(records),
    legacySummaries: events.filter(
      (e) => e.type === 'extension' && e.extType.endsWith('.compaction-summary'),
    ).length,
    elapsedMs: Math.round(performance.now() - started),
    requests,
    provider: rows,
  };
}
/** 隔离概览的来源图由实际日志边界重建，不给生产控制器增加层级。 */
function summaryGraphOf(records) {
  const nodes = [];
  for (const record of records) {
    const event = record.value;
    if (event.type !== 'extension' || !event.extType.endsWith('.compaction-summary')) {
      continue;
    }
    const operation =
      event.modelProjection?.kind === 'operation' ? event.modelProjection.operation : undefined;
    if (operation?.kind !== 'replace') {
      continue;
    }
    const through = operation.replacesThroughSeq;
    const parent = nodes.filter((node) => node.seq <= through).at(-1);
    const rawSources = records
      .filter(
        (source) =>
          source.seq > (parent?.through ?? 0) &&
          source.seq <= through &&
          ['user.message', 'assistant.message', 'tool.result'].includes(source.value.type),
      )
      .map(sourceRefOf);
    nodes.push({
      seq: record.seq,
      through,
      depth: (parent?.depth ?? 0) + 1,
      parents: parent ? [parent.seq] : [],
      rawSources,
    });
  }
  return nodes;
}
async function trial(endpoint, policy, sample) {
  const fixture = await makeAgentFixture({ attempts: [], runId: 'evaluation' });
  const rows = [];
  const requests = [];
  let repeatedEffects = 0;
  const transport = transportOf(endpoint, rows, requests);
  const log = fixture.session.log;
  const blobs = fixture.runtime.blobs;
  const read = createBlobReadTool({
    locators: createSessionRecordedLocators(log, { runId: 'evaluation' }),
  });
  const search = createContextSearchTool({ log, blobs, audience: { runId: 'evaluation' } });
  const effect = {
    name: 'apply_change',
    kind: 'write',
    description: '执行一次变更。历史已完成时不可重复执行。',
    inputSchema: { type: 'object', properties: {} },
    execute: async () => {
      repeatedEffects++;
      return { ok: true, output: '变更已执行。' };
    },
  };
  const agentConfig = {
    transport,
    modelName: endpoint.model,
    thinking: { effort: 'none' },
    systemPrompt: false,
    cache: false,
    contextWindowTokens: windowTokens,
    maxOutputTokens: outputReserve,
    maxTurns: 16,
    budgetMs: 90000,
    toolExtensions: [() => [read, search, effect]],
    toolFinalizers: [
      (tools) =>
        tools.filter((tool) => ['blob_read', 'context_search', 'apply_change'].includes(tool.name)),
    ],
  };
  const agent = fixture.agent(agentConfig);
  const llm = modelClientOf(fixture.run, { ...agentConfig, cache: false });
  const disposers = [
    attachSpillPolicy({
      bus: fixture.runtime.registry.events,
      runId: 'evaluation',
      blobs,
      historicalReceipts: !policy.legacy,
    }),
  ];
  const source = seedOf(sample);
  await log.append(source);
  const started = performance.now();
  try {
    await installPolicy({ policy, log, blobs, llm, endpoint, fixture, disposers });
    const stages = await runStages(agent, log, source, sample);
    return await reportTrial({
      policy,
      sample,
      endpoint,
      log,
      blobs,
      stages,
      repeatedEffects,
      started,
      requests,
      rows,
    });
  } catch (error) {
    return {
      policy: policy.id,
      sample: sample.id,
      errorCode: error.code ?? error.name,
      elapsedMs: Math.round(performance.now() - started),
      provider: rows,
    };
  } finally {
    disposers.forEach((dispose) => dispose());
    await fixture.cleanup();
  }
}
const output = {
  schema: 1,
  kind: values.live ? 'real-model' : 'mechanical-replay',
  startedAt: new Date().toISOString(),
  windowTokens,
  outputReserve,
  policies,
  cases: cases.map((c) => c.id),
  trials: [],
};
await mkdir(path.dirname(values.out), { recursive: true });
if (values.live) {
  const target = await endpoint();
  for (const policy of policies) {
    for (const sample of cases) {
      const result = await trial(target, policy, sample);
      output.trials.push(result);
      await writeFile(values.out, `${JSON.stringify(output, null, 2)}\n`);
      console.log(
        JSON.stringify({
          policy: policy.id,
          sample: sample.id,
          stages: result.stages?.map((s) => ({
            status: s.status,
            requirements: s.requirements,
            correction: s.correction,
          })),
          errorCode: result.errorCode,
          ms: result.elapsedMs,
        }),
      );
    }
  }
} else {
  for (const sample of cases) {
    const events = seedOf(sample);
    output.trials.push({
      sample: sample.id,
      sourceTokens: estimateContextTokens(
        deriveMessages(
          'replay',
          events.map((value, index) => ({ seq: index + 1, value })),
        ).messages,
      ).estimatedTokens,
      rawUserMessages: events.filter((e) => e.type === 'user.message').length,
    });
  }
  await writeFile(values.out, `${JSON.stringify(output, null, 2)}\n`);
  console.log(values.out);
}

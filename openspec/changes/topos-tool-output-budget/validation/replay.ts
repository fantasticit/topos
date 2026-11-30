/** 固定轨迹的本地回放，不调用远端模型；数据只报告实际入窗量与估算量。 */
import { writeFile } from 'node:fs/promises';
import { runAgentLoop } from '../../../../packages/topos-core/src/loop/run.js';
import { estimateTokens } from '../../../../packages/topos-core/src/loop/history.js';
import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
} from '../../../../packages/topos-core/src/testing/loop-fixture.js';

const fixtures = [
  {
    name: 'ascii-500-lines',
    text: Array.from({ length: 500 }, (_, i) => `line ${i}: const sample = ${i};`).join('\n'),
    batch: 1,
  },
  { name: 'multilingual', text: '中文正文😀\\n"café'.repeat(3000), batch: 6 },
  { name: 'escaped-output', text: '\\"\n\t'.repeat(12000), batch: 6 },
];
const results = [];
for (const item of fixtures) {
  const calls = Array.from({ length: item.batch }, (_, i) => ({
    callId: `call-${i}`,
    name: 'Probe',
  }));
  const fx = await makeLoopFixture([toolStep(calls), textStep('完成')]);
  try {
    const outcome = await runAgentLoop({
      runId: 'replay',
      log: fx.log,
      model: fx.model,
      modelName: 'test-model',
      contextWindowTokens: 8192,
      input: userInput('读取'),
      toolContext: fx.toolContext,
      tools: [fakeTool({ name: 'Probe', reply: { ok: true, output: item.text } })],
    });
    const resultsInRequest =
      fx.transport.requests[1]?.messages
        .filter(({ role }) => role === 'tool')
        .map(({ role, content }) => ({ role, content })) ?? [];
    const body = JSON.stringify(resultsInRequest);
    const records = (await fx.records()).filter((value) => value.type === 'tool.result');
    const saved = await Promise.all(
      records.map(
        async (value) =>
          value.locator !== undefined &&
          new TextDecoder().decode(await fx.toolContext.blobs.get(value.locator)) === item.text,
      ),
    );
    results.push({
      name: item.name,
      batchSize: item.batch,
      windowTokens: 8192,
      rawCodeUnits: item.text.length,
      rawUtf8Bytes: Buffer.byteLength(item.text),
      status: outcome.status,
      modelCalls: fx.transport.requests.length,
      framedCodeUnits: body.length,
      framedUtf8Bytes: Buffer.byteLength(body),
      estimatedTextTokens: estimateTokens(resultsInRequest),
      allOriginalsRecoverable: saved.every(Boolean),
    });
  } finally {
    await fx.cleanup();
  }
}
await writeFile(
  new URL(`./${process.argv[2]}.json`, import.meta.url),
  `${JSON.stringify({ transport: 'scripted, no remote model', fixtures: results }, null, 2)}\n`,
);

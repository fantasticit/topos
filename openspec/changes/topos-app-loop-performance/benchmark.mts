import { execFileSync } from 'node:child_process';
import { strict as assert } from 'node:assert';
import ts from 'typescript';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { deriveMessages } from '../../../packages/topos-core/src/session/derive.js';
import { registerModelVisibleEvent } from '../../../packages/topos-core/src/session/model-visible.js';

import {
  historicalFileRowOf,
  recordKeyOf,
} from '../../../packages/topos-app/src/features/conversation/model/transcript/transcript-files.js';
import { historicalFilesByBlockOf as historicalFiles } from '../../../packages/topos-app/src/features/conversation/model/transcript/transcript-history-files.js';

const baseline = process.argv.includes('--baseline');
const root = new URL('../../../', import.meta.url);
const baseSha = '76b54dbee9622bef9e8e22b5dbdb903d765408e2';
function original(path: string) {
  return execFileSync('git', ['show', `${baseSha}:${path}`], { cwd: root, encoding: 'utf8' });
}
function compile(source: string) {
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
}
let project = deriveMessages;
let assignFiles = historicalFiles;
if (baseline) {
  const sourcePath = 'packages/topos-core/src/session/derive.ts';
  const moduleSource = compile(original(sourcePath)).replace(
    /from (['"])(\.[^'"]+)\1/g,
    (_all, quote, specifier) =>
      `from ${quote}${new URL(specifier, new URL(sourcePath, root)).href}${quote}`,
  );
  project = (
    await import(`data:text/javascript;base64,${Buffer.from(moduleSource).toString('base64')}`)
  ).deriveMessages;
  const component = original(
    'packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx',
  );
  const start = component.indexOf('function historicalFilesByBlockOf(');
  const functionSource = component.slice(start, component.indexOf('/** `memo`', start));
  assignFiles = new Function(
    'historicalFileRowOf',
    'recordKeyOf',
    `${compile(functionSource)}; return historicalFilesByBlockOf;`,
  )(historicalFileRowOf, recordKeyOf);
}

function measure(name: string, workload: () => unknown) {
  for (let i = 0; i < 3; i++) {
    workload();
  }
  const samples: number[] = [];
  let result: unknown;
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    result = workload();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  const json = JSON.stringify(result, (_key, value) => (value instanceof Map ? [...value] : value));
  process.stdout.write(
    `${JSON.stringify({
      name,
      medianMs: samples[4],
      minMs: samples[0],
      digest: createHash('sha256').update(json).digest('hex'),
    })}\n`,
  );
}

for (const turns of [100, 1000, 3000]) {
  const blocks = Array.from({ length: turns }, (_, i) => ({
    kind: 'assistant',
    rows: [{ id: `row-${i}`, kind: 'text', seq: i, frozen: true, runId: `run-${i}` }],
  }));
  const runIds = blocks.map((_, i) => `run-${i}`);
  const indexes = new Map(blocks.map((block, i) => [block.rows[0].id, i]));
  const files = runIds.flatMap((runId, i) =>
    Array.from({ length: 5 }, (_, j) => ({
      owner: 'fixture',
      id: `file-${i}-${j}`,
      name: `${i}-${j}`,
      runId,
    })),
  );
  measure(`app-${turns}-turns-${files.length}-files`, () =>
    assignFiles(blocks, indexes, runIds, files, new Map()),
  );
}

const off = registerModelVisibleEvent('fixture.perf-slot', (event) => ({
  kind: 'slot',
  slot: 'context',
  role: 'user',
  content: [{ kind: 'text', text: String(event.payload.text) }],
}));
try {
  for (const turns of [100, 1000, 3000]) {
    const records = Array.from({ length: turns }, (_, i) => [
      { type: 'user.message', text: `input-${i}` },
      { type: 'extension', extType: 'fixture.perf-slot', payload: { text: `context-${i}` } },
      { type: 'assistant.message', text: `answer-${i}` },
    ])
      .flat()
      .map((value, i) => ({ seq: i + 1, value }));
    measure(`loop-${turns}-turns-${records.length}-events`, () => project('perf-session', records));
    const plain = records.filter(({ value }) => value.type !== 'extension');
    measure(`loop-plain-${turns}-turns`, () => project('perf-session', plain));
    assert.equal(project('perf-session', records).messages.length, turns * 2 + 1);
  }
} finally {
  off();
}

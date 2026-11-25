import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { canonicalSessionEventDigest } from '../../../packages/topos-core/src/session/projection-materialization.ts';
import { digestOf } from '../../../packages/topos-core/src/session/provenance.ts';
import {
  TOOL_PRESENTATION_PENDING_TYPE as P,
  TOOL_PRESENTATION_COMPLETED_TYPE as C,
  TOOL_PRESENTATION_RECEIPT_TYPE as R,
} from '../../../packages/topos-core/src/protocol/tool-presentation.ts';

const BASELINE = '7a1b09bf2';
const temporary: string[] = [];
process.on('exit', () => temporary.forEach((file) => unlinkSync(file)));
async function load(relative: string) {
  let file = resolve(relative);
  if (process.argv.includes('--baseline')) {
    let content = execFileSync('git', ['show', `${BASELINE}:${relative}`], { encoding: 'utf8' });
    content = content.replace(
      "from '../session/presentation-materialization.js'",
      `from '../session/.performance-audit-${process.pid}.ts'`,
    );
    file = join(dirname(file), `.performance-audit-${process.pid}.ts`);
    writeFileSync(file, content);
    temporary.push(file);
  }
  return import(pathToFileURL(file).href);
}
const { inspectPresentationMaterialization } = await load(
  'packages/topos-core/src/session/presentation-materialization.ts',
);
const { toolPresentationMaterializationSnapshot } = await load(
  'packages/topos-core/src/loop/presentation-materialization.ts',
);
const { createLineSplitter } = await load('packages/topos-cli/src/transport/line-stream.ts');
const { turnRunClosed } = await load(
  'packages/topos-app/src/features/conversation/model/transcript/transcript-groups.ts',
);

function measure(name, fn) {
  for (let i = 0; i < 3; i++) {
    fn();
  }
  const times = [];
  let result;
  for (let i = 0; i < 9; i++) {
    const start = performance.now();
    result = fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  process.stdout.write(
    `${JSON.stringify({
      name,
      medianMs: times[4],
      hash: createHash('sha256')
        .update(JSON.stringify(result, (_k, v) => (v instanceof Set ? [...v] : v)))
        .digest('hex'),
    })}\n`,
  );
}
function history(count) {
  const records = [];
  const push = (value) => records.push({ seq: records.length + 1, value });
  for (let i = 0; i < count; i++) {
    const source = { type: 'assistant.message', toolCalls: [{ callId: `c${i}`, name: 'opaque' }] };
    push(source);
    const targetSeq = records.length,
      targetDigest = canonicalSessionEventDigest(source);
    const descriptor = {
      owner: 'fixture.owner',
      toolName: 'opaque',
      uiPresentation: { title: '操作', icon: 'plug', tone: 'indigo' },
    };
    const call = { ...descriptor, callId: `c${i}`, descriptorDigest: digestOf(descriptor) };
    push({ type: 'extension', extType: P, payload: { type: P, targetDigest, calls: [call] } });
    push({ type: 'extension', extType: R, payload: { type: R, ...call, targetSeq, targetDigest } });
    push({ type: 'extension', extType: C, payload: { type: C, pendingSeq: targetSeq + 1 } });
  }
  return records;
}
for (const n of [100, 1000, 3000]) {
  const records = history(n);
  measure(`core-receipts-${n}`, () => inspectPresentationMaterialization(records));
  measure(`core-recovery-snapshot-${n}`, () => toolPresentationMaterializationSnapshot(records));
}
for (const n of [100, 10000]) {
  const records = Array.from({ length: n }, (_, i) => ({
    seq: i + 1,
    value: { type: 'user.message', text: '输入' },
  }));
  measure(`core-plain-${n}`, () => inspectPresentationMaterialization(records));
}
for (const n of [64, 1024, 4096]) {
  const chunks = Array.from({ length: n }, () => 'x'.repeat(1024));
  measure(`cli-fragmented-${n}KiB`, () => {
    const splitter = createLineSplitter();
    for (const chunk of chunks) {
      splitter.push(chunk);
    }
    return splitter.push('\n');
  });
}
for (const n of [100, 10000, 100000]) {
  const rows = Array.from({ length: n }, (_, i) => ({ id: `r${i}`, kind: 'text', runId: 'r' }));
  rows.push({ id: 'settled', kind: 'notice', runId: 'r', runStatus: 'ok' });
  measure(`app-settlement-${n}`, () => {
    let result;
    for (let i = 0; i < 100; i++) {
      result = turnRunClosed(rows, undefined);
    }
    return result;
  });
}

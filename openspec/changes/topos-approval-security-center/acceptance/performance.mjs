import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtemp, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// 测量真实 ReadStream 数据，不用调用次数或传入游标代替实际 I/O。
let bytes = 0;
const original = fs.createReadStream;
fs.createReadStream = (...args) => {
  const stream = original(...args);
  stream.on('data', (chunk) => {
    bytes += Buffer.byteLength(chunk);
  });
  return stream;
};
syncBuiltinESMExports();
const { openSessionLog, createSessionApprovalRuleReader } =
  await import('../../../../packages/topos-core/dist/index.js');
const { createLocalEventStore } =
  await import('../../../../packages/topos-core/dist/store/local/event-store.js');
const root = await mkdtemp(path.join(tmpdir(), 'topos-approval-io-'));
const store = createLocalEventStore({ root });
const log = openSessionLog({ store, sessionId: 'session' });
const history = { type: 'user.message', text: '会话历史'.repeat(256) };
await log.append(Array.from({ length: 5000 }, () => history));
let folded = 0;
const read = createSessionApprovalRuleReader({
  ...log,
  async *read(cursor) {
    for await (const record of log.read(cursor)) {
      folded += 1;
      yield record;
    }
  },
});
await read();
const historyBytes = (await stat(path.join(root, 'session/events-00000.jsonl'))).size;
bytes = 0;
folded = 0;
const timings = [];
for (let index = 0; index < 100; index += 1) {
  const started = performance.now();
  await log.append([history]);
  await read();
  timings.push(performance.now() - started);
}
const appendBytes = (await stat(path.join(root, 'session/events-00000.jsonl'))).size - historyBytes;
assert.equal(folded, 100);
assert.ok(bytes <= appendBytes * 2 + 1024, `尾部实际 I/O 超标：${bytes}`);
const measuredBytes = bytes;
bytes = 0;
await read();
assert.equal(bytes, 0);
const sorted = timings.toSorted((left, right) => left - right);
const result = {
  historyEvents: 5000,
  historyBytes,
  appendedEvents: 100,
  appendBytes,
  actualReadBytes: measuredBytes,
  foldedEvents: folded,
  caughtUpReadBytes: bytes,
  appendAndApprovalP50Ms: sorted[49],
  appendAndApprovalP95Ms: sorted[94],
  boundary: '本实例独占追加的热路径；外部增长复核旧前缀，冷启动全扫描，元数据随分片数增长。',
};
await writeFile(path.join(root, 'performance.json'), JSON.stringify(result, null, 2));
process.stdout.write(`${JSON.stringify({ root, ...result }, null, 2)}\n`);

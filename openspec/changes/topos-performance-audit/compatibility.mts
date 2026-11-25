import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createLineSplitter } from '../../../packages/topos-cli/src/transport/line-stream.ts';
import { turnRunClosed } from '../../../packages/topos-app/src/features/conversation/model/transcript/transcript-groups.ts';

const file = 'packages/topos-cli/src/transport/line-stream.ts';
const temporary = join(dirname(resolve(file)), `.performance-compat-${process.pid}.ts`);
writeFileSync(temporary, execFileSync('git', ['show', `7a1b09bf2:${file}`]));
try {
  const baseline = await import(pathToFileURL(temporary).href);
  let seed = 5293;
  const random = (max: number): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % max;
  };
  for (let round = 0; round < 2000; round += 1) {
    const oldDrops: number[] = [],
      newDrops: number[] = [];
    const limit = random(32) + 1;
    const old = baseline.createLineSplitter({
      maxLineBytes: limit,
      onOverflow: (n: number) => oldDrops.push(n),
    });
    const next = createLineSplitter({ maxLineBytes: limit, onOverflow: (n) => newDrops.push(n) });
    for (let chunk = 0; chunk < 50; chunk += 1) {
      const text = Array.from(
        { length: random(24) },
        () => ['x', '中', '\n', '\r', ' ', '😀'][random(6)],
      ).join('');
      assert.deepEqual(next.push(text), old.push(text));
      assert.deepEqual(newDrops, oldDrops);
      if (random(9) === 0) {
        assert.deepEqual(next.flush(), old.flush());
      }
    }
    assert.deepEqual(next.flush(), old.flush());
  }
  for (let round = 0; round < 10000; round += 1) {
    const rows = Array.from({ length: random(100) }, (_, index) => ({
      id: String(index),
      kind: 'notice' as const,
      runId: [undefined, 'a', 'b'][random(3)],
      ...(random(12) === 0 ? { runStatus: 'ok' as const } : {}),
    }));
    const historical = random(2) === 0 ? undefined : 'ok';
    const settlement = rows.map((row) => row.runStatus !== undefined).lastIndexOf(true);
    const runId = rows[Math.max(settlement, 0)]?.runId;
    const expected =
      rows.slice(settlement + 1).every((row) => row.runId === runId) &&
      (settlement >= 0 || historical !== undefined);
    assert.equal(turnRunClosed(rows, historical), expected);
  }
  process.stdout.write(
    `${JSON.stringify({
      cliScenarios: 2000,
      cliChunks: 100000,
      appScenarios: 10000,
      seed: 5293,
      result: 'passed',
    })}\n`,
  );
} finally {
  unlinkSync(temporary);
}

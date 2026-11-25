import { createHash } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { makeLoopFixture, type LoopFixture } from '@topos/core/testing';
import { deriveMessages } from '@topos/core';
import {
  foldHistoricalSegments,
  estimateContextTokens,
  protectedSourceSeqs,
  recoverUnavailableViews,
} from '@topos/core/extension';
import { boundSegmentDirectory } from '@/directory';
let f: LoopFixture | undefined;
afterEach(async () => f?.cleanup());
it('长期历史的目录有界，原始来源仍全保留且当前所有者快照不折叠', async () => {
  f = await makeLoopFixture([]);
  const target = f;
  for (let i = 0; i < 15; i++) {
    await target.log.append([
      { type: 'user.message', text: `用户要求${i}` },
      { type: 'assistant.message', text: '历史证据'.repeat(600) },
    ]);
  }
  await target.log.append([
    {
      type: 'extension',
      extType: 'fixture.state',
      payload: {},
      modelProjection: {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'slot',
          role: 'user',
          slot: 'fixture',
          content: [{ kind: 'text', text: '当前状态'.repeat(2000) }],
        },
      },
    },
    { type: 'user.message', text: '继续' },
  ]);
  const estimate = (messages: Parameters<typeof estimateContextTokens>[0]) =>
    estimateContextTokens(messages).estimatedTokens;
  const options = { log: target.log, blobs: target.toolContext.blobs, budget: 1000, estimate };
  const baseline = deriveMessages(target.log.sessionId, await target.log.records()).messages.map(
    ({ role, content }) => ({
      role,
      digest: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
    }),
  );
  await foldHistoricalSegments(options);
  const before = deriveMessages(target.log.sessionId, await target.log.records());
  expect(before.messages.filter((m) => m.origin.sourceType === 'session.view-commit')).toHaveLength(
    15,
  );
  expect(await boundSegmentDirectory(options)).toBe(1);
  const records = await target.log.records();
  const after = deriveMessages(target.log.sessionId, records);
  expect(after.messages.filter((m) => m.origin.sourceType === 'session.view-commit')).toHaveLength(
    7,
  );
  expect(records.filter((r) => r.value.type === 'assistant.message')).toHaveLength(15);
  expect([...protectedSourceSeqs(records)]).toEqual([31]);
  await recoverUnavailableViews({ log: target.log, available: async () => false });
  expect(
    deriveMessages(target.log.sessionId, await target.log.records()).messages.map(
      ({ role, content }) => ({
        role,
        digest: createHash('sha256').update(JSON.stringify(content)).digest('hex'),
      }),
    ),
  ).toEqual(baseline);
  expect(
    after.messages.some(
      (m) =>
        m.origin.seq === 31 && m.content[0]?.kind === 'text' && m.content[0].text.length === 8000,
    ),
  ).toBe(true);
});

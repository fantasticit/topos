/**
 * 推理续传状态的往返：传输层交出 → 写进 `assistant.message` → **重新打开日志**之后的
 * 下一次请求里原样带着它。
 *
 * 续传状态对 core 不透明，所以这里用一份假的载荷：要验的是「循环把它落盘、投影把它
 * 带回去」，不是任何具体线上形状。没有推理文字（不请求摘要时的常态）也必须带回去。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import { createModelClient } from '@/model/client';
import type { ModelStreamChunk, ReasoningReplay } from '@/model/types';
import { openSessionLog } from '@/session/log';
import type { SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';

import { createFakeTransport, type ScriptedAttempt } from '../model/support';
import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

const REPLAY: ReasoningReplay = {
  wire: 'test-wire',
  model: 'test-model',
  items: [{ opaque: 'state-1' }],
};

function withReplay(attempt: ScriptedAttempt): ScriptedAttempt {
  const chunks = [...(attempt.chunks ?? [])];
  const stopAt = chunks.findIndex((chunk) => chunk.type === 'stop');
  const replay: ModelStreamChunk = { type: 'reasoning_replay', replay: REPLAY };
  chunks.splice(stopAt, 0, replay);
  return { chunks };
}

let fixture: LoopFixture | undefined;
let root: string | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
  if (root !== undefined) {
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
    root = undefined;
  }
});

async function runOnce(
  attempts: readonly ScriptedAttempt[],
  text: string,
  current: LoopFixture,
  logRoot: string,
) {
  const transport = createFakeTransport({ attempts });
  const log = openSessionLog({
    store: createLocalEventStore<SessionEvent>({ root: logRoot }),
    sessionId: 'sess-replay',
  });
  await runAgentLoop({
    runId: `run-${text}`,
    log,
    model: createModelClient({ transport }),
    modelName: 'test-model',
    tools: [fakeTool({ name: 'Probe' })],
    toolContext: current.toolContext,
    events: current.sink,
    input: userInput(text),
  });
  return { transport, log };
}

describe('推理续传状态的往返', () => {
  it('写进 assistant.message，重新打开日志后的下一次请求里原样带回', async () => {
    fixture = await makeLoopFixture([]);
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-replay-')));

    const first = await runOnce(
      [withReplay(toolStep([{ callId: 'c1', name: 'Probe' }])), textStep('完成')],
      '执行',
      fixture,
      root,
    );
    const written = (await first.log.records())
      .map((record) => record.value)
      .filter((event) => event.type === 'assistant.message');

    expect(written.map((event) => event.reasoningReplay)).toEqual([REPLAY, undefined]);

    const second = await runOnce([textStep('好')], '继续', fixture, root);
    const assistant = second.transport.requests[0]?.messages.filter(
      (message) => message.role === 'assistant',
    );
    const replayed = assistant?.flatMap((message) =>
      message.content.flatMap((block) =>
        block.kind === 'reasoning' && block.replay !== undefined ? [block.replay] : [],
      ),
    );

    expect(replayed).toEqual([REPLAY]);
  });
});

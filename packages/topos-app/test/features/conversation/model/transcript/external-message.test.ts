import { expect, it } from 'vitest';
import { createServerJournal, unknownAgentEvent } from '@topos/core/protocol';
import {
  applyFrame,
  emptyTranscript,
  groupTurns,
} from '@/features/conversation/model/transcript/transcript-model.js';

it('同一外部轮次的工具和文件归属具名回复，重放仍按网络帧去重', () => {
  const journal = createServerJournal({ runId: 'replay-parent' });
  const message = unknownAgentEvent('topos.external-agent.message', {
    agent: 'Codex',
    messageId: 'message',
    text: 'ANSWER',
    done: true,
  });
  const events = [
    message,
    { type: 'tool.started' as const, callId: 'turn:tool', name: 'Write', kind: 'write' as const },
  ];
  let state = emptyTranscript();
  for (const event of events) {
    const frame = journal.event(
      unknownAgentEvent('topos.external-agent.replay-frame', { event, runId: 'turn' }),
    );
    state = applyFrame(state, frame);
    expect(applyFrame(state, frame)).toBe(state);
  }
  expect(state.rows.every((row) => row.runId === 'turn')).toBe(true);
  expect(groupTurns(state.rows)).toHaveLength(1);
});

it('外部失败终态保留身份、原因和状态，重放不显示为成功', () => {
  const journal = createServerJournal({ runId: 'failed' });
  const state = applyFrame(
    emptyTranscript(),
    journal.event(
      unknownAgentEvent('topos.external-agent.message', {
        type: 'topos.external-agent.message',
        agent: 'Codex',
        messageId: 'one',
        text: 'PROVIDER_ERROR',
        done: true,
        status: 'failed',
      }),
    ),
  );
  expect(state.rows[0]).toMatchObject({
    speaker: 'Codex',
    text: 'PROVIDER_ERROR',
    frozen: true,
    status: 'failed',
  });
});

it('外部回复按实际执行者流式合并和分组，不从正文猜测说话者', () => {
  let state = emptyTranscript();
  for (const [agent, id] of [
    ['Codex', 'one'],
    ['Claude Code', 'two'],
  ]) {
    const journal = createServerJournal({ runId: id! });
    for (const [text, done] of [
      ['A', false],
      ['B', false],
      ['', true],
    ] as const) {
      state = applyFrame(
        state,
        journal.event(
          unknownAgentEvent('topos.external-agent.message', {
            type: 'topos.external-agent.message',
            agent,
            messageId: id,
            text,
            done,
          }),
        ),
      );
    }
  }
  expect(state.rows).toHaveLength(2);
  expect(state.rows.every((row) => row.kind === 'text')).toBe(true);
  expect(state.rows.map((row) => [row.speaker, row.text, row.frozen])).toEqual([
    ['Codex', 'AB', true],
    ['Claude Code', 'AB', true],
  ]);
  expect(groupTurns(state.rows)).toHaveLength(2);
  const native = createServerJournal({ runId: 'native' });
  state = applyFrame(
    state,
    native.event({
      type: 'message.delta',
      channel: 'answer',
      text: '**Codex**',
      messageId: 'native',
    }),
  );
  expect(state.rows.at(-1)?.speaker).toBeUndefined();
});

it('外部思考进入原生折叠思考行，不混入最终正文', () => {
  const journal = createServerJournal({ runId: 'turn' });
  const state = applyFrame(
    emptyTranscript(),
    journal.event(
      unknownAgentEvent('topos.external-agent.message', {
        agent: 'Claude Code',
        messageId: 'thinking',
        text: 'EXTERNAL_THOUGHT',
        channel: 'thinking',
        done: false,
      }),
    ),
  );
  expect(state.rows[0]).toMatchObject({
    kind: 'think',
    speaker: 'Claude Code',
    text: 'EXTERNAL_THOUGHT',
    frozen: false,
  });
  expect(state.rows.filter((row) => row.kind === 'text')).toHaveLength(0);
});

it('同一执行者的不同轮次不合并，执行信息和用量保持各自归属', () => {
  const rows = ['first', 'second'].map((runId, index) => ({
    id: runId,
    runId,
    kind: 'text' as const,
    role: 'assistant' as const,
    speaker: 'Claude Code',
    text: 'BODY',
    seq: index,
    frozen: true,
  }));
  const blocks = groupTurns(rows);
  expect(blocks).toHaveLength(2);
  expect(
    blocks.map((block) => (block.kind === 'assistant' ? block.rows[0]?.runId : undefined)),
  ).toEqual(['first', 'second']);
});

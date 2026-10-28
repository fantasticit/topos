import { replayEvents } from '@topos/core';
import { createServerJournal } from '@topos/core/protocol';
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';

import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model';
import { groupTurns } from '@/features/conversation/model/transcript/transcript-turns';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript';

afterEach(cleanup);

it('历史回放的每张前置展示卡都归入触发它的用户轮次', () => {
  const prelude = (runId: string, at: number) => ({
    type: 'extension',
    extType: 'plugin.p_Zml4dHVyZQ.context',
    payload: { runId },
    at,
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: { kind: 'slot', slot: 'fixture', role: 'user', audience: { runId }, content: [] },
    },
    uiPresentation: {
      version: 1,
      kind: 'descriptor',
      descriptor: { title: runId, key: runId, icon: 'database', blocks: [] },
    },
  });
  const values = [
    { type: 'session.started', sessionId: 'session-1' },
    { type: 'run.model', runId: 'run-1', at: 110 },
    prelude('run-1', 120),
    { type: 'user.message', text: '第一轮', at: 100 },
    { type: 'assistant.message', text: '第一轮回答', at: 130 },
    { type: 'run.model', runId: 'run-2', at: 210 },
    prelude('run-2', 220),
    { type: 'user.message', text: '第二轮', at: 200 },
    { type: 'assistant.message', text: '第二轮回答', at: 230 },
  ];
  const records = values.map((value, index) => ({ seq: index + 1, value })) as never;
  const journal = createServerJournal({ runId: 'replay-session-1' });
  let state = emptyTranscript();
  for (const event of replayEvents(records)) {
    state = applyFrame(state, journal.event(event) as never);
  }
  const blocks = groupTurns(state.rows);
  const userIndexes = blocks.flatMap((block, index) => (block.kind === 'user' ? [index] : []));
  expect(userIndexes).toHaveLength(2);
  for (const [turn, index] of userIndexes.entries()) {
    expect(blocks[index + 1]?.kind).toBe('assistant');
    const next = blocks[index + 1];
    expect(
      next?.kind === 'assistant' &&
        next.rows.filter((row) => row.kind === 'view').map((row) => row.viewKey),
    ).toEqual([`run-${String(turn + 1)}`]);
  }
  expect(
    blocks
      .slice(0, userIndexes[0])
      .flatMap((block) =>
        block.kind === 'assistant' ? block.rows.filter((row) => row.kind === 'view') : [],
      ),
  ).toHaveLength(0);
});

it('完成轮次的前置卡默认收在过程摘要，展开后才显示', async () => {
  const values = [
    { type: 'session.started', sessionId: 'session-1' },
    { type: 'run.model', runId: 'run-1', at: 110 },
    {
      type: 'extension',
      extType: 'plugin.p_Zml4dHVyZQ.context',
      payload: { runId: 'run-1' },
      at: 120,
      modelProjection: {
        version: 1,
        kind: 'operation',
        operation: {
          kind: 'slot',
          slot: 'fixture',
          role: 'user',
          audience: { runId: 'run-1' },
          content: [],
        },
      },
      uiPresentation: {
        version: 1,
        kind: 'descriptor',
        descriptor: { title: '参考内容', icon: 'database', blocks: [] },
      },
    },
    { type: 'user.message', text: '提问', at: 100 },
    { type: 'assistant.message', text: '回答', at: 130 },
  ];
  const journal = createServerJournal({ runId: 'replay-session-1' });
  let state = emptyTranscript();
  for (const event of replayEvents(
    values.map((value, index) => ({ seq: index + 1, value })) as never,
  )) {
    state = applyFrame(state, journal.event(event) as never);
  }
  const { container } = render(
    <TranscriptPane
      transcript={state}
      session={{
        sessionId: 'session-1',
        workspaceId: 'workspace-1',
        phase: 'idle',
        pendingRequests: [],
      }}
      historicalStatuses={['ok']}
    />,
  );
  const turn = [...container.querySelectorAll('article[data-role="assistant"]')].find((item) =>
    item.textContent?.includes('回答'),
  );
  const summary = turn?.querySelector('[data-turn-process-summary]');
  expect(summary).not.toBeNull();
  expect(turn?.querySelector('[data-turn-process-content]')).toBeNull();
  await userEvent.setup().click(summary as HTMLElement);
  expect(turn?.querySelector('[data-turn-process-content]')).not.toBeNull();
});

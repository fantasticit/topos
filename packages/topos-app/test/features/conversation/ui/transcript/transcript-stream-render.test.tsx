import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/*
 * 守的不变量：流式时每个增量的重渲代价与历史长短无关——只有正在写的那一轮重渲，
 * 其余已挂载的轮次整轮跳过。计数点是每一轮助手回复渲染时都会读一次的会话身份。
 */
const identityReads = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/features/conversation/ui/session-presentation-context.js', async (load) => {
  const actual =
    await load<typeof import('@/features/conversation/ui/session-presentation-context.js')>();
  return {
    ...actual,
    useSessionIdentity: () => {
      identityReads.count += 1;
      return actual.useSessionIdentity();
    },
  };
});

const { TranscriptPane } = await import('@/features/conversation/ui/transcript/AppTranscript.js');

afterEach(cleanup);

function rowsOf(turns: number, tail: string): GuiRow[] {
  const rows = Array.from(
    { length: turns },
    (_, index) =>
      [
        {
          id: `u${String(index)}`,
          kind: 'text',
          role: 'user',
          text: `问 ${String(index)}`,
          seq: index * 2 + 1,
          frozen: true,
        },
        {
          id: `a${String(index)}`,
          kind: 'text',
          role: 'assistant',
          text: `答 ${String(index)}`,
          seq: index * 2 + 2,
          frozen: true,
        },
      ] as GuiRow[],
  ).flat();
  rows[rows.length - 1] = { ...rows.at(-1)!, text: tail, frozen: false };
  return rows;
}

const SESSION = {
  sessionId: 's1',
  workspaceId: 'w1',
  phase: 'running' as const,
  pendingRequests: [],
};

function readsPerDelta(turns: number): number {
  const first = rowsOf(turns, '正在写');
  const view = render(
    <TranscriptPane transcript={{ rows: first, lastSeq: 1, seen: new Set() }} session={SESSION} />,
  );
  const next = [...first.slice(0, -1), { ...first.at(-1)!, text: '正在写更多' }];
  identityReads.count = 0;
  view.rerender(
    <TranscriptPane transcript={{ rows: next, lastSeq: 2, seen: new Set() }} session={SESSION} />,
  );
  const reads = identityReads.count;
  cleanup();
  return reads;
}

it('流式增量只重渲正在写的那一轮，与已挂载的历史轮数无关', () => {
  expect(readsPerDelta(6)).toBe(readsPerDelta(2));
});

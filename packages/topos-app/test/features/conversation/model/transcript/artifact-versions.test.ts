import { expect, it } from 'vitest';
import { createServerJournal, type AgentEvent } from '@topos/core/protocol';
import {
  applyFrame,
  emptyTranscript,
  surfaceRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { publishedFileFrame, supersededFileFrame } from '@/../test/fixtures/file-frames';
function published(id: string): AgentEvent {
  return publishedFileFrame({
    id,
    name: 'index.html',
    kind: 'code',
    mediaType: 'text/html',
    bytes: 1,
    digest: id,
    createdAt: 1,
    labels: [],
    origin: { runId: 'turn' },
    locator: id,
  });
}
it('版本替代隐藏旧卡片，重放旧发布不能复活，同名独立文件仍保留', () => {
  const journal = createServerJournal({ runId: 'turn' });
  let state = emptyTranscript();
  for (const event of [
    published('old'),
    published('new'),
    supersededFileFrame('old', 'new') as AgentEvent,
    published('old'),
    published('independent'),
  ]) {
    state = applyFrame(state, journal.event(event));
  }
  expect(surfaceRows(state.rows).map((row) => row.id)).toEqual([
    'artifact-new',
    'artifact-independent',
  ]);
  expect(state.rows.find((row) => row.id === 'artifact-old')?.status).toBe('superseded');
});

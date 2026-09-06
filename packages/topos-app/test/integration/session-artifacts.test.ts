import { latestArtifactOf } from '@/features/conversation/model/session-artifacts.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { expect, it } from 'vitest';

function row(id: string, sessionId: string, createdAt: number): LibraryRow {
  return {
    id,
    sessionId,
    createdAt,
    name: id,
    kind: 'file',
    status: 'ready',
    bytes: 1,
    mediaType: 'text/plain',
  };
}

it('取当前会话最近的一件产物，而不是列表里的头一条', () => {
  const library = [row('old', 's1', 1), row('other', 's2', 9), row('fresh', 's1', 5)];
  expect(latestArtifactOf(library, 's1')?.id).toBe('fresh');
});

it('会话还没有产物或尚未选中会话时给不出目标', () => {
  expect(latestArtifactOf([row('a', 's2', 1)], 's1')).toBeUndefined();
  expect(latestArtifactOf([row('a', 's2', 1)], undefined)).toBeUndefined();
  expect(latestArtifactOf([row('a', 's2', 1)], null)).toBeUndefined();
});

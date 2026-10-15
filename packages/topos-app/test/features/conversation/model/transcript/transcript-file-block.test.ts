/**
 * 文件块（U14，硬切 C3b）进转录的三条规则：身份是 (owner, 文件标识)、`replaces` 只改
 * 同一 owner 的那一行、已被取代的不因重发复活。owner 一律取自事件类型。
 */
import { describe, expect, it } from 'vitest';

import { createServerJournal, type AgentEvent } from '@topos/core/protocol';
import { pluginEventType } from '@topos/plugin-contract';

import {
  applyFrame,
  emptyTranscript,
  surfaceRows,
} from '@/features/conversation/model/transcript/transcript-model.js';
import type { TranscriptState } from '@/features/conversation/model/transcript/transcript-types.js';
import {
  FILE_OWNER,
  publishedFileFrame,
  supersededFileFrame,
} from '@/../test/fixtures/file-frames';

const OTHER = pluginEventType('@fixture/other-files', 'published');

function fold(events: readonly unknown[]): TranscriptState {
  const journal = createServerJournal({ runId: 'r1' });
  return events.reduce<TranscriptState>(
    (state, event) => applyFrame(state, journal.event(event as AgentEvent)),
    emptyTranscript(),
  );
}

function shown(state: TranscriptState) {
  return surfaceRows(state.rows).map((row) => [row.pluginOwner, row.fileId, row.name]);
}

describe('文件块进转录', () => {
  it('每份文件落成一行文件，带着 owner；只有文件块的描述不另画卡片', () => {
    const state = fold([publishedFileFrame({ id: 'f1', name: 'a.md', bytes: 3 })]);

    expect(state.rows.map((row) => row.kind)).toEqual(['file']);
    expect(shown(state)).toEqual([[FILE_OWNER, 'f1', 'a.md']]);
  });

  it('文件块之外还有正文块时，文件照常进文件区，正文仍画成一张卡', () => {
    const type = pluginEventType(FILE_OWNER, 'mixed');
    const state = fold([
      {
        type: '$unknown',
        unknownType: type,
        payload: {
          type,
          display: {
            title: '合成',
            blocks: [
              { kind: 'text', text: '说明' },
              { kind: 'files', files: [{ id: 'f1', name: 'a.md' }] },
            ],
          },
        },
      },
    ]);

    expect(state.rows.map((row) => row.kind).sort()).toEqual(['file', 'view']);
  });

  it('replaces 把同一 owner 的旧版标成已取代，新版记下它顶替了谁', () => {
    const state = fold([
      publishedFileFrame({ id: 'v1', name: 'a.ts' }),
      publishedFileFrame({ id: 'v2', name: 'a.ts' }),
      supersededFileFrame('v1', { id: 'v2', name: 'a.ts' }),
    ]);

    expect(shown(state)).toEqual([[FILE_OWNER, 'v2', 'a.ts']]);
    expect(state.rows.find((row) => row.fileId === 'v2')?.supersedes).toBe('v1');
    expect(state.rows.find((row) => row.fileId === 'v1')?.status).toBe('superseded');
  });

  it('同一 owner 的同一文件后到者整条替换先到者，位置取首帧', () => {
    const state = fold([
      publishedFileFrame({ id: 'v1', name: 'a.ts' }),
      publishedFileFrame({ id: 'x', name: 'x.md' }),
      publishedFileFrame({ id: 'v1', name: 'renamed.ts', bytes: 9 }),
    ]);

    expect(shown(state)).toEqual([
      [FILE_OWNER, 'v1', 'renamed.ts'],
      [FILE_OWNER, 'x', 'x.md'],
    ]);
    expect(state.rows[0]?.bytes).toBe(9);
  });

  it('只有取代帧时（例如版本恢复补发）也画得出取代者那一行', () => {
    const state = fold([
      publishedFileFrame({ id: 'v1', name: 'a.ts' }),
      supersededFileFrame('v1', { id: 'v2', name: 'a.ts', bytes: 4 }),
    ]);

    expect(shown(state)).toEqual([[FILE_OWNER, 'v2', 'a.ts']]);
  });

  it('replaces 指向一份不存在的文件时不改任何别的行', () => {
    const before = fold([publishedFileFrame({ id: 'a', name: 'a.md' })]);
    const after = fold([
      publishedFileFrame({ id: 'a', name: 'a.md' }),
      supersededFileFrame('missing', { id: 'b', name: 'b.md' }),
    ]);

    expect(after.rows.find((row) => row.fileId === 'a')).toEqual(before.rows[0]);
    expect(shown(after)).toEqual([
      [FILE_OWNER, 'a', 'a.md'],
      [FILE_OWNER, 'b', 'b.md'],
    ]);
  });

  it('已被取代的文件因重连重放再收到发布帧时不复活', () => {
    const state = fold([
      publishedFileFrame({ id: 'v1', name: 'a.ts' }),
      supersededFileFrame('v1', { id: 'v2', name: 'a.ts' }),
      publishedFileFrame({ id: 'v1', name: 'a.ts' }),
    ]);

    expect(shown(state)).toEqual([[FILE_OWNER, 'v2', 'a.ts']]);
  });

  it('另一个 owner 的同一文件标识既不覆盖、也取代不了这一行', () => {
    const state = fold([
      publishedFileFrame({ id: 'shared', name: 'mine.md' }),
      publishedFileFrame({ id: 'shared', name: 'theirs.md' }, OTHER),
      supersededFileFrame('shared', { id: 'next', name: 'next.md' }, OTHER),
    ]);

    expect(shown(state)).toEqual([
      [FILE_OWNER, 'shared', 'mine.md'],
      ['@fixture/other-files', 'next', 'next.md'],
    ]);
    expect(
      state.rows.filter((row) => row.fileId === 'shared').map((row) => row.status ?? 'current'),
    ).toEqual(['current', 'superseded']);
  });

  it('不是命名空间帧的文件块不进文件区（规则只对 owner 解析得出的帧生效）', () => {
    const state = fold([
      {
        type: '$unknown',
        unknownType: 'fixture.legacy-files',
        payload: {
          type: 'fixture.legacy-files',
          display: { title: '旧', blocks: [{ kind: 'files', files: [{ id: 'f', name: 'f' }] }] },
        },
      },
    ]);

    expect(state.rows.map((row) => row.kind)).toEqual(['view']);
  });
});

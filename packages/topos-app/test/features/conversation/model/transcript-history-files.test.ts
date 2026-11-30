import { describe, expect, it } from 'vitest';

import { historicalFilesByBlockOf } from '@/features/conversation/model/transcript/transcript-history-files.js';
import {
  recordKeyOf,
  type TranscriptFileRecord,
} from '@/features/conversation/model/transcript/transcript-files.js';
import type {
  GuiRow,
  TranscriptBlock,
} from '@/features/conversation/model/transcript/transcript-types.js';

function block(id: string, runId?: string, speaker?: string): TranscriptBlock {
  const row: GuiRow = {
    id,
    kind: 'text',
    seq: 1,
    frozen: true,
    ...(runId === undefined ? {} : { runId }),
    ...(speaker === undefined ? {} : { speaker }),
  };
  return { kind: 'assistant', rows: [row] };
}

function file(id: string, runId?: string, owner = 'fixture'): TranscriptFileRecord {
  return { id, owner, name: id, ...(runId === undefined ? {} : { runId }) };
}

function ids(rows: readonly GuiRow[] | undefined) {
  return rows?.map((row) => [row.pluginOwner, row.fileId]);
}

describe('历史文件按运行归属', () => {
  it('仅在同一运行最后一个宿主块补文件，保留来源顺序并按 owner 去重', () => {
    const known = file('same', 'run-a');
    const blocks = [
      block('a-first', 'run-a'),
      block('b', 'run-b'),
      block('a-last', 'run-a'),
      block('foreign', 'run-a', 'speaker'),
    ];
    const result = historicalFilesByBlockOf(
      blocks,
      new Map(),
      [],
      [
        known,
        file('second', 'run-a'),
        file('same', 'run-a', 'other'),
        file('third', 'run-a'),
        file('b-file', 'run-b'),
        file('orphan'),
      ],
      new Map([['run-a', new Set([recordKeyOf(known)])]]),
    );
    expect([...result.keys()]).toEqual(['a-last', 'b']);
    expect(ids(result.get('a-last'))).toEqual([
      ['fixture', 'second'],
      ['other', 'same'],
      ['fixture', 'third'],
    ]);
    expect(ids(result.get('b'))).toEqual([['fixture', 'b-file']]);
  });

  it('历史标识优先于回放行标识，未归属块和没有文件的运行不串数据', () => {
    const result = historicalFilesByBlockOf(
      [block('replay', 'replay-session'), block('empty', 'empty'), block('unowned')],
      new Map([['replay', 0]]),
      ['actual'],
      [file('actual-file', 'actual'), file('wrong', 'replay-session'), file('none')],
      new Map(),
    );
    expect(ids(result.get('replay'))).toEqual([['fixture', 'actual-file']]);
    expect(result.get('empty')).toEqual([]);
    expect(result.has('unowned')).toBe(false);
  });
});

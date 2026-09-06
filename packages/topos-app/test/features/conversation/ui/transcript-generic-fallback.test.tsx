import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  type GuiRow,
  type GuiRowKind,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { presentationOf } from '@/shared/lib/presentation.js';

afterEach(cleanup);

function transcriptOf(rows: readonly GuiRow[]): TranscriptState {
  return { rows, lastSeq: rows.length, seen: new Set<string>() };
}

describe('转录的兜底分支', () => {
  /**
   * **新的一类行不许再静默消失。**
   *
   * 分派链的末端此前是 `return null`：任何 app 不认识的 `kind` 走到那里就没了——
   * 没有报错、没有痕迹，屏幕上少一块内容而谁都不知道。这是本条路的最低价值，
   * 因此判据落在"那一行到底有没有出现在 DOM 里"。
   */
  it('认不出的行类型退回一行提示，而不是消失', () => {
    const row: GuiRow = {
      id: 'row-1',
      kind: 'acme-indexer.finished' as GuiRowKind,
      seq: 1,
      frozen: true,
      preview: '索引重建完毕',
    };
    const { container } = render(
      <TranscriptPane transcript={transcriptOf([row])} session={undefined} />,
    );
    expect(container.querySelector('[data-row="acme-indexer.finished"]')).not.toBeNull();
  });

  /** 自带呈现描述的行走通用渲染器：它说得出几块，屏幕上就该有几块。 */
  it('自带呈现描述的行画成一张通用卡片', () => {
    const view = presentationOf({
      title: '重建索引',
      blocks: [
        { kind: 'fields', fields: [{ key: '文件', value: 128 }] },
        { kind: 'chips', chips: ['Read'] },
      ],
    });
    const row: GuiRow = { id: 'row-1', kind: 'view', seq: 1, frozen: true, ...{ view } };
    const { container } = render(
      <TranscriptPane transcript={transcriptOf([row])} session={undefined} />,
    );
    expect(container.querySelectorAll('[data-presentation-block]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-presentation-field]')).toHaveLength(1);
  });
});

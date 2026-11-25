import type { ModelContentBlock, ModelMessage, ModelRole, SessionEvent } from './types.js';
import type { StoredRecord } from '../store/types.js';
import { projectionKeyOf } from './model-visible.js';
import { inspectProjectionMaterialization } from './projection-materialization.js';
import { projectionFor } from './source-projection.js';
import type { SourceVisibility, ViewCommitEvent, ViewEdit } from './view-types.js';

export interface ViewDraft {
  messages: Map<number, ModelMessage>;
  sourceVisibility: Map<number, SourceVisibility>;
  coverage: Map<number, readonly number[]>;
  restored: Set<number>;
}
type Mint = (
  seq: number,
  sourceType: string,
  role: ModelRole,
  content: readonly ModelContentBlock[],
) => ModelMessage;

/** 原位置替换；不能按摘要写入序号把历史挪到当前输入之后。 */
function spliceMessages(
  draft: ViewDraft,
  selected: Set<number>,
  replacements: readonly [number, ModelMessage][],
): void {
  const next = new Map<number, ModelMessage>();
  let inserted = false;
  for (const [seq, message] of draft.messages) {
    const coverage = draft.coverage.get(seq) ?? [seq];
    if (coverage.some((source) => selected.has(source))) {
      if (!inserted) {
        replacements.forEach(([key, value]) => next.set(key, value));
        inserted = true;
      }
      draft.coverage.delete(seq);
    } else {
      next.set(seq, message);
    }
  }
  draft.messages = next;
}

function replacementOf(
  edit: Exclude<ViewEdit, { kind: 'map' }>,
  records: readonly StoredRecord<SessionEvent>[],
  draft: ViewDraft,
  mint: Mint,
): readonly [number, ModelMessage][] {
  const first = edit.sources[0]!.seq;
  if (edit.kind === 'segment') {
    return [
      [first, mint(first, 'session.view-commit', 'assistant', [{ kind: 'text', text: edit.text }])],
    ];
  }
  if (edit.kind === 'user') {
    const original = draft.messages.get(first);
    if (original === undefined) {
      return [];
    }
    const content = original.content.map((block) =>
      block.kind === 'text' ? { ...block, text: edit.text } : block,
    );
    return [[first, mint(first, original.origin.sourceType, original.role, content)]];
  }
  const materialized = inspectProjectionMaterialization(records);
  return edit.sources.flatMap((ref): [number, ModelMessage][] => {
    if (draft.sourceVisibility.get(ref.seq)?.representation === 'superseded') {
      return [];
    }
    const record = records.find(({ seq }) => seq === ref.seq);
    if (record === undefined) {
      return [];
    }
    const projection = projectionFor(record.value, materialized.modelByTarget.get(ref.seq));
    if (!projection || projection.kind === 'system') {
      return [];
    }
    return [
      [ref.seq, mint(ref.seq, projectionKeyOf(record.value), projection.role, projection.content)],
    ];
  });
}

export function applyViewCommit(
  event: ViewCommitEvent,
  commitSeq: number,
  records: readonly StoredRecord<SessionEvent>[],
  draft: ViewDraft,
  mint: Mint,
  originalOrder?: readonly ModelMessage[],
): void {
  for (const edit of event.edits) {
    if (edit.kind === 'map') {
      continue;
    }
    const selected = new Set(edit.sources.map((ref) => ref.seq));
    const replacements = replacementOf(edit, records, draft, mint);
    spliceMessages(draft, selected, replacements);
    for (const [seq] of replacements) {
      draft.coverage.set(seq, edit.kind === 'segment' ? [...selected] : [seq]);
    }
    for (const ref of edit.sources) {
      if (draft.sourceVisibility.get(ref.seq)?.representation === 'superseded') {
        continue;
      }
      let representation: SourceVisibility['representation'] = 'hidden';
      if (edit.kind === 'restore') {
        representation = 'equivalent';
      }
      if (edit.kind === 'user') {
        representation = 'partial';
      }
      if (edit.kind === 'segment' && edit.summary !== undefined) {
        representation = 'summarized';
      }
      draft.sourceVisibility.set(ref.seq, {
        digest: ref.digest,
        representation,
        viewSeq: commitSeq,
      });
      if (edit.kind === 'restore') {
        draft.restored.add(ref.seq);
      }
    }
  }
  if (originalOrder !== undefined) {
    orderRestoredMessages(draft, originalOrder);
  }
}

function orderRestoredMessages(draft: ViewDraft, original: readonly ModelMessage[]): void {
  const order = new Map(original.map((message, index) => [message.origin.seq, index]));
  const rank = (seq: number) => {
    const positions = (draft.coverage.get(seq) ?? [seq]).flatMap((source) =>
      order.has(source) ? [order.get(source)!] : [],
    );
    return positions.length === 0 ? Number.MAX_SAFE_INTEGER : Math.min(...positions);
  };
  draft.messages = new Map([...draft.messages].sort(([left], [right]) => rank(left) - rank(right)));
}

import { describe, expect, it } from 'vitest';

import { toolPresentationMaterializationSnapshot } from '@/loop/presentation-materialization';
import { inspectPresentationMaterialization } from '@/session/presentation-materialization';
import { canonicalSessionEventDigest } from '@/session/projection-materialization';
import { digestOf } from '@/session/provenance';
import type { SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';
import {
  TOOL_PRESENTATION_PENDING_TYPE as PENDING,
  TOOL_PRESENTATION_RECEIPT_TYPE as RECEIPT,
  TOOL_PRESENTATION_COMPLETED_TYPE as COMPLETED,
} from '@/protocol/tool-presentation';

function completedHistory(count: number): StoredRecord<SessionEvent>[] {
  const records: StoredRecord<SessionEvent>[] = [];
  const push = (value: SessionEvent): void => {
    records.push({ seq: records.length + 1, value });
  };
  for (let index = 0; index < count; index += 1) {
    const source: SessionEvent = {
      type: 'assistant.message',
      toolCalls: [{ callId: `call-${index}`, name: 'opaque' }],
    };
    push(source);
    const targetSeq = records.length;
    const targetDigest = canonicalSessionEventDigest(source);
    const descriptor = {
      owner: 'fixture.owner',
      toolName: 'opaque',
      uiPresentation: { title: '操作', icon: 'plug', tone: 'indigo' },
    };
    const call = { ...descriptor, callId: `call-${index}`, descriptorDigest: digestOf(descriptor) };
    push({
      type: 'extension',
      extType: PENDING,
      payload: { type: PENDING, targetDigest, calls: [call] },
    });
    push({
      type: 'extension',
      extType: RECEIPT,
      payload: { type: RECEIPT, ...call, targetSeq, targetDigest },
    });
    push({
      type: 'extension',
      extType: COMPLETED,
      payload: { type: COMPLETED, pendingSeq: targetSeq + 1 },
    });
  }
  return records;
}

describe('长日志的展示回执校验', () => {
  it('独立事务保留全部解封结果且扫描次数随日志线性增长', () => {
    const records = completedHistory(100);
    let reads = 0;
    const observed = records.map((record) => ({
      seq: record.seq,
      get value() {
        reads += 1;
        return record.value;
      },
    }));
    const state = inspectPresentationMaterialization(observed);
    expect(state.conflicts).toEqual([]);
    expect([...state.completed]).toEqual(Array.from({ length: 100 }, (_, index) => index * 4 + 2));
    expect(state.verifiedReceiptSeqs.size).toBe(100);
    expect(state.unresolved).toEqual([]);
    expect(reads).toBeLessThan(records.length * 40);
  });

  it('恢复快照的批次保持输入顺序和源记录，且不重复全日志扫描', () => {
    const records = completedHistory(100);
    let reads = 0;
    const observed = records.map((record) => ({
      seq: record.seq,
      get value() {
        reads += 1;
        return record.value;
      },
    }));
    const snapshot = toolPresentationMaterializationSnapshot(observed);
    expect(snapshot.status).toBe('recovered');
    expect(snapshot.completedBatches).toHaveLength(100);
    expect(snapshot.completedBatches[50]).toEqual(records.slice(200, 204));
    expect(reads).toBeLessThan(records.length * 50);
    const reversed = completedHistory(1).reverse();
    expect(toolPresentationMaterializationSnapshot(reversed).completedBatches[0]).toEqual(reversed);
  });

  it('完成标记区间内有无关记录时仍拒绝解封', () => {
    const records = completedHistory(1);
    const marker = records.pop()!;
    records.push({ seq: 4, value: { type: 'user.message', text: '插入' } }, { ...marker, seq: 5 });
    expect(inspectPresentationMaterialization(records).conflictedPending.has(2)).toBe(true);
  });

  it('乱序数组保留按序号校验及重复完成标记的拒收语义', () => {
    const records = completedHistory(2);
    expect(inspectPresentationMaterialization([...records].reverse()).conflicts).toEqual([]);
    records.push({ ...records[3]!, seq: 9 });
    expect(inspectPresentationMaterialization(records).conflictedPending.has(2)).toBe(true);
  });
});

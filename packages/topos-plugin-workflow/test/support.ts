/**
 * 本包用例的公共零件。
 *
 * **为什么这里要自己写一个内存事件流**：`@topos/core` 刻意不转出任何具体实现的工厂
 * （`createLocalEventStore` 一类），接缝的具体化只发生在组合根。这条规矩对插件同样
 * 生效——那正是"插件造不出任何接缝"这句话的兑现处。于是本包要一份真的 `WorkStore`
 * 时，只能自己按 `EventStore` 这个**接口**做一份内存实现，而不是去引核心的内部路径。
 *
 * 这不是权宜：搬出去之前那条集成用例用的是真目录 + `createLocalEventStore`，测的却
 * 从来不是"盘上的字节对不对"（那是 `store/local` 自己的用例的事），而是「模板落成的
 * 约束在重新读一遍之后还在不在」。内存流照样答得出这个问题，还省掉了临时目录。
 */
import type { AppendResult, EventStore, SegmentInfo, StoredRecord } from '@topos/core';
import { applyWorkOperation, createWorkStore, type WorkStore } from '@topos/plugin-work';

/**
 * 一份内存事件流。**多条流各记各的**——工作项存储同时用会话流与工作区流，
 * 混成一条会让"跨会话的项"与"本会话的项"分不出来。
 */
export interface MemoryEventStore extends EventStore<unknown> {
  /** 已写入的记录数，只给用例看"到底落了几条"。 */
  count(stream: string): number;
}

export function memoryEventStore(): MemoryEventStore {
  const streams = new Map<string, unknown[]>();
  const of = (stream: string): unknown[] => {
    const found = streams.get(stream) ?? [];
    streams.set(stream, found);
    return found;
  };

  return {
    async append(stream: string, records: readonly unknown[]): Promise<AppendResult> {
      const target = of(stream);
      const from = target.length + 1;
      target.push(...records);
      return { from, to: target.length };
    },
    async *read(stream: string, fromSeq = 0): AsyncIterable<StoredRecord<unknown>> {
      // 逐条拷贝出去：调用方拿到的记录不该是本 Map 里那个对象本身。
      for (const [index, value] of [...of(stream)].entries()) {
        if (index + 1 > fromSeq) {
          yield { seq: index + 1, value };
        }
      }
    },
    async segments(stream: string): Promise<readonly SegmentInfo[]> {
      const target = of(stream);
      if (target.length === 0) {
        return [];
      }
      return [
        { index: 0, id: '0', fromSeq: 1, toSeq: target.length, count: target.length, bytes: 0 },
      ];
    },
    async lastSeq(stream: string): Promise<number> {
      return of(stream).length;
    },
    count: (stream: string) => of(stream).length,
  };
}

/** 一份真的工作项存储，落在内存流上。**判定全走产品代码**（`applyWorkOperation`）。 */
export function memoryWorkStore(store: MemoryEventStore, sessionId = 's1'): WorkStore {
  return createWorkStore({
    applyOperation: applyWorkOperation,
    session: { sessionId, store, streamId: `session-${sessionId}` },
    workspaceStore: store,
  });
}

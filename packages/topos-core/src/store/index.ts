/**
 * 存储接缝：`ctx.store` 的接口与本地盘实现。
 *
 * 三个面各管一类东西，缺一不可：
 *  - `EventStore`：只追加、分片、按序号读 —— 会话日志；
 *  - `BlobStore`：内容寻址、不可变、不透明定位符 —— 溢出、附件、产物；
 *  - `DocStore`：可变的具名小文档、原子替换 —— `workspace.json`、`profile.json`。
 *
 * 接口（`types.ts`）与实现（`local/`）分离，是为了让替换后端只换一个工厂函数：
 * 调用方拿到的一律是接口，不认识任何具体实现。
 *
 * 注意：这是 AGENT_HOME 持久化，不是 `ctx.workspaceFs`（agent 可见的工作区文件）。
 * 两者语义完全不同，不可互换。
 */
export type {
  AppendResult,
  BlobEntry,
  BlobLocator,
  BlobRef,
  BlobStore,
  DocInfo,
  DocKey,
  DocStore,
  EventStore,
  BoundedReadOptions,
  SegmentInfo,
  StoreErrorCode,
  StoredRecord,
  StreamId,
} from './types.js';
export { StoreError } from './types.js';

export type { SpillOptions, SpillResult } from './spill.js';
export { TRUNCATION_MARKER, spillText } from './spill.js';

/**
 * 运行索引：`DocStore` 之上的一层，不是第四个面。
 * 它答的是「按运行标识找回现场」——这条事实在别处根本记不下来（见 `run-index.ts`）。
 */
export type { RunIndex, RunIndexDocStore, RunLocation } from './run-index.js';
export { RUN_INDEX_PREFIX, createRunIndex, isIndexableRunId, runIndexKey } from './run-index.js';

export type { LocalEventStoreOptions } from './local/event-store.js';
export { createLocalEventStore } from './local/event-store.js';
export type { LocalBlobStoreOptions } from './local/blob-store.js';
export { createLocalBlobStore } from './local/blob-store.js';
export type { LocalDocStoreOptions } from './local/doc-store.js';
export { createLocalDocStore } from './local/doc-store.js';

/**
 * `src/library/` —— 工作区级的产物索引、检索与保留策略。
 *
 * 划分：
 *  - `records.ts`    只追加的记录流 → 当前视图（纯函数回放）；
 *  - `tombstone.ts`  墓碑：**「已清理」与「不存在」必须可区分**；
 *  - `search.ts`     检索，**只在元数据上工作**；
 *  - `retention.ts`  保留策略（时间 / 数量 / 总大小 + 历史版本更短的那份）；
 *  - `rebuild.ts`    索引损坏时从内容寻址存储重建；
 *  - `library.ts`    装配：索引流 + 对象存储 → 资料库；
 *  - `announce.ts`   发布宣告：协议上那两个产物事件的**唯一发出点**。
 */
export type { ArtifactEntry, ArtifactStatus, ProjectOptions } from './records.js';
export { ARTIFACT_STATUSES, artifactsOf, projectRecords } from './records.js';

export type { ArtifactLookup } from './tombstone.js';
export { explainLookup, lookupOf, tombstoneRecord } from './tombstone.js';

export type { ArtifactQuery } from './search.js';
export { filterEntries } from './search.js';

export type { RetentionEviction, RetentionPolicy } from './retention.js';
export { DEFAULT_RETENTION_POLICY, assertRetentionPolicy, planRetention } from './retention.js';

export type { RebuildInput, RebuildReport, SalvageReport } from './rebuild.js';
export { rebuildArtifactIndex, salvageIndex } from './rebuild.js';

export type {
  ArtifactLibrary,
  ArtifactLibraryOptions,
  SweepOptions,
  SweepReport,
} from './library.js';
export { ARTIFACT_INDEX_STREAM, createArtifactLibrary } from './library.js';

export type { AnnouncePublicationsOptions, ArtifactAnnouncer } from './announce.js';
export { announcePublications } from './announce.js';

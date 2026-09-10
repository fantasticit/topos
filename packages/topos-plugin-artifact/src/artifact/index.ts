/**
 * `src/artifact/` —— 交付物的声明、快照、溯源与版本链。
 *
 * 划分：
 *  - `types.ts`    词汇表：产物、溯源、索引记录、错误码；
 *  - `digest.ts`   内容摘要（Web Crypto，不绑 Node）；
 *  - `media.ts`    媒体类型与粗分类的推断——**只回答「是什么」，不回答「算不算产物」**；
 *  - `sniff.ts`    按内容的魔数认格式（**字节的事实，不是对意图的猜测**）；
 *  - `naming.ts`   名字与格式对不上时怎么兜：类型由内容兜底、缺席的扩展名按已知事实补；
 *  - `publish.ts`  发布即快照；
 *  - `collect.ts`  约定输出目录的轮次末扫描；
 *  - `version.ts`  版本链（**声明的，不是推断的**）；
 *  - `view.ts`     投影成协议视图（**线上只有不透明定位符，没有下载地址**）；
 *  - `export.ts`   导出到工作区之外——那是跨越边界，走审批。
 *
 * 索引与检索在 `src/library/`：那是资料库的事，本目录只管一个产物怎么产生。
 */
export type {
  Artifact,
  ArtifactErrorCode,
  ArtifactId,
  ArtifactKind,
  ArtifactOrigin,
  ArtifactPinRecord,
  ArtifactPublishRecord,
  ArtifactRecord,
  ArtifactTombstoneRecord,
  ArtifactVia,
  TombstoneReason,
} from './types.js';
export {
  ARTIFACT_ERROR_CODES,
  ARTIFACT_KINDS,
  ARTIFACT_VIA,
  ArtifactError,
  TOMBSTONE_REASONS,
  assertArtifactName,
  isArtifactError,
  isArtifactKind,
  isArtifactVia,
} from './types.js';

export { ARTIFACT_DIGEST_ALGORITHM, digestOf } from './digest.js';

export { DEFAULT_MEDIA_TYPE, extensionOf, kindOf, mediaTypeOf } from './media.js';

export type { SniffedFormat } from './sniff.js';
export { sniffFormat } from './sniff.js';

export type { CompletedArtifactName } from './naming.js';
export { completeArtifactName, hasPlausibleExtension, inferMediaType } from './naming.js';

export type { ArtifactBlobReader, ArtifactBlobWriter, ArtifactFs } from './ports.js';

export type { PublishArtifactInput, SnapshotDeps } from './publish.js';
export { snapshotArtifact } from './publish.js';

export type {
  CollectOutputInput,
  CollectedArtifact,
  CollectedDigest,
  DigestCache,
} from './collect.js';
export { DEFAULT_OUTPUT_DIRNAME, collectOutputDir, type CollectOutcome } from './collect.js';
export {
  COLLECT_IGNORED_DIRS,
  COLLECT_IGNORED_NAMES,
  COLLECT_ROUND_LIMIT,
  collectLimitedMessageOf,
  isIgnoredCollectPath,
} from './collect-policy.js';

/**
 * 草稿目录名。**家在 `@topos/core/protocol`**（三个目录名同住一处），这里只是转出来
 * 摆在交付目录名旁边——两个工具的落点是一对，找一个就该看见另一个。
 * **不许在本包另写一份字面量。**
 */
export { DEFAULT_DRAFTS_DIRNAME } from '@topos/core/protocol';

export type { AutoSupersedesInput } from './version.js';
export { headsOf, historyOf, resolveAutoSupersedes, supersededIds } from './version.js';

export { artifactPublishedEvent, artifactSupersededEvent, artifactViewOf } from './view.js';

export type {
  ArtifactExportDeps,
  ArtifactExportInput,
  ArtifactExportLibrary,
  ArtifactExportOutcome,
} from './export.js';
export { ARTIFACT_EXPORT_ACTION, exportArtifact } from './export.js';

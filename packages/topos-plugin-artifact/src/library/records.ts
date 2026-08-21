/**
 * 索引记录的投影：**只追加的记录流 → 当前视图**（design D5）。
 *
 * 索引是只追加的行式记录，与整体设计一致：可被文本工具直接查看、可增量同步、
 * 易于修复。代价是「当前状态」不是躺在那里的一张表，而要靠回放得出——本文件就是
 * 那次回放。它必须是**纯函数**：同一串记录任何时候回放出同一个视图，
 * 否则「索引是唯一真相」这句话就没有意义。
 *
 * 三条规则：
 *  - 发布记录建立条目；重复标识按后到的算（重放与断点续传下可能出现重复）。
 *  - 墓碑不删条目，只把它的状态改成「已清理」。
 *  - 标记保留是独立的一条记录，因为索引改不了已经写进去的东西。
 */
import type { Artifact, ArtifactId, ArtifactRecord, TombstoneReason } from '../artifact/types.js';
import { supersededIds } from '../artifact/version.js';

export const ARTIFACT_STATUSES = ['available', 'cleaned'] as const;
export type ArtifactStatus = (typeof ARTIFACT_STATUSES)[number];

/** 索引里的一条产物：元数据 + 它现在的状态。**元数据在清理后依然保留。** */
export interface ArtifactEntry {
  readonly artifact: Artifact;
  readonly status: ArtifactStatus;
  /** 用户标记保留的产物永不被自动清理。 */
  readonly pinned: boolean;
  /** 是否已被别的产物取代（即不是所在链的最新一环）。 */
  readonly superseded: boolean;
  readonly cleanedAt?: number | undefined;
  readonly cleanReason?: TombstoneReason | undefined;
}

interface Mutable {
  artifact: Artifact;
  status: ArtifactStatus;
  pinned: boolean;
  cleanedAt: number | undefined;
  cleanReason: TombstoneReason | undefined;
}

export interface ProjectOptions {
  /**
   * 只接纳属于这个工作区的记录。
   *
   * 看似多余（索引本就是工作区级的），但它挡的是一条真实的路径：索引文件被拷贝、
   * 工作区被改名、或者某个宿主把两份索引拼在了一起。跨工作区读取是硬约束，
   * 越靠近数据的地方守一道，越不容易被绕过去。
   */
  readonly workspaceId?: string | undefined;
}

/**
 * 回放记录得到当前视图，**保持发布顺序**。
 *
 * 顺序不排序、不按时间重排：索引是只追加的，写入顺序就是发生顺序；按 `createdAt`
 * 重排会让注入的时钟一旦回拨就打乱因果，而版本链恰恰依赖因果。
 */
export function projectRecords(
  records: readonly ArtifactRecord[],
  options: ProjectOptions = {},
): readonly ArtifactEntry[] {
  const entries = new Map<ArtifactId, Mutable>();

  for (const record of records) {
    if (record.op === 'publish') {
      const artifact = record.artifact;
      if (options.workspaceId !== undefined && artifact.workspaceId !== options.workspaceId) {
        continue;
      }
      entries.set(artifact.id, {
        artifact,
        status: 'available',
        pinned: artifact.pinned === true,
        cleanedAt: undefined,
        cleanReason: undefined,
      });
      continue;
    }
    const target = entries.get(record.id);
    if (target === undefined) {
      // 指向未知标识的记录一律丢弃：它要么来自别的工作区，要么是残片。
      // 凭空造一个没有元数据的条目，只会让界面显示一行什么都答不出的空壳。
      continue;
    }
    if (record.op === 'tombstone') {
      target.status = 'cleaned';
      target.cleanedAt = record.at;
      target.cleanReason = record.reason;
    } else {
      target.pinned = record.pinned;
    }
  }

  const artifacts = [...entries.values()].map((entry) => entry.artifact);
  const taken = supersededIds(artifacts);
  return [...entries.values()].map((entry) =>
    Object.freeze({
      artifact: entry.artifact,
      status: entry.status,
      pinned: entry.pinned,
      superseded: taken.has(entry.artifact.id),
      ...(entry.cleanedAt === undefined ? {} : { cleanedAt: entry.cleanedAt }),
      ...(entry.cleanReason === undefined ? {} : { cleanReason: entry.cleanReason }),
    }),
  );
}

/** 条目 → 产物，供版本链那几个按产物工作的纯函数使用。 */
export function artifactsOf(entries: readonly ArtifactEntry[]): readonly Artifact[] {
  return entries.map((entry) => entry.artifact);
}

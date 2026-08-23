/**
 * 保留策略（design D7）。
 *
 * 产物会无限增长，必须有清理，且**清理规则要可预测**——用户能事先说得出「我的东西
 * 什么时候会没」，才谈得上信任这个资料库。四条维度：时间、数量、总大小，
 * 外加被取代的历史版本适用**更短**的保留期（版本链中间环节的价值随时间衰减最快）。
 *
 * 标记保留的产物永不被自动清理，且它**不占用**数量与大小的淘汰名额之外的豁免：
 * 它照常计入总量统计（那是事实），只是永远不会被选中淘汰。这一条不能反过来——
 * 若 pin 的东西不计入总量，用户 pin 满一屋子之后上限就形同虚设。
 *
 * 清理**只删内容，索引保留墓碑**：本模块只产出「该淘汰谁、为什么」，
 * 落墓碑与删对象由 `library.ts` 执行。
 */
import { ArtifactError, type ArtifactId, type TombstoneReason } from '../artifact/types.js';

import type { ArtifactEntry } from './records.js';

export interface RetentionPolicy {
  /** 从创建时间算起的保留期。 */
  readonly maxAgeMs: number;
  /** 被取代的历史版本的保留期，**必须更短**。 */
  readonly supersededMaxAgeMs: number;
  /** 每工作区的产物数量上限，超出时按时间淘汰。 */
  readonly maxCount: number;
  /** 每工作区的产物总大小上限（字节），超出时按时间淘汰。 */
  readonly maxBytes: number;
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * 缺省策略。
 *
 * 数字本身不神圣，但**必须有一份缺省**：没有缺省就等于没有清理，而「产物无限增长」
 * 是一个只会在磁盘写满那天才被发现的问题。历史版本按 3 天算，是「同一次任务的中间版
 * 通常在当天就失去价值，但跨夜续做的场景要留得住」这两条之间的折中。
 */
export const DEFAULT_RETENTION_POLICY: RetentionPolicy = Object.freeze({
  maxAgeMs: 30 * DAY,
  supersededMaxAgeMs: 3 * DAY,
  maxCount: 500,
  maxBytes: 2 * 1024 * 1024 * 1024,
});

export function assertRetentionPolicy(policy: RetentionPolicy): RetentionPolicy {
  const positive = (value: number, label: string): void => {
    if (!Number.isFinite(value) || value <= 0) {
      throw new ArtifactError(
        'INVALID_ARTIFACT_INPUT',
        `保留策略的 ${label} 必须是正有限数，收到：${String(value)}`,
      );
    }
  };
  positive(policy.maxAgeMs, 'maxAgeMs');
  positive(policy.supersededMaxAgeMs, 'supersededMaxAgeMs');
  positive(policy.maxCount, 'maxCount');
  positive(policy.maxBytes, 'maxBytes');
  if (policy.supersededMaxAgeMs > policy.maxAgeMs) {
    throw new ArtifactError(
      'INVALID_ARTIFACT_INPUT',
      `被取代版本的保留期（${policy.supersededMaxAgeMs}ms）必须不长于常规保留期（${policy.maxAgeMs}ms）：` +
        '历史版本比最新版活得更久，用户会在列表里看到一堆过期的中间产物，而最终版反倒先没了。',
    );
  }
  return policy;
}

export interface RetentionEviction {
  readonly id: ArtifactId;
  readonly reason: TombstoneReason;
}

/** 可被淘汰的条目：已清理的不再重复清理，标记保留的永不入选。 */
function isEvictable(entry: ArtifactEntry): boolean {
  return entry.status !== 'cleaned' && !entry.pinned;
}

function ageReason(entry: ArtifactEntry): TombstoneReason {
  return entry.superseded ? 'superseded-expired' : 'expired';
}

function expired(entry: ArtifactEntry, policy: RetentionPolicy, now: number): boolean {
  const limit = entry.superseded ? policy.supersededMaxAgeMs : policy.maxAgeMs;
  return now - entry.artifact.createdAt > limit;
}

/**
 * 算出这次该淘汰谁。**纯函数**：同样的输入任何时候给出同样的名单，
 * 于是「为什么这份东西没了」永远答得出来。
 *
 * 三条上限依次生效，且顺序有意义：先按时间清（那是最可解释的一条），
 * 剩下的再看数量与总大小。反过来的话，一次超量会把还在保留期内的新产物先淘汰掉，
 * 而过期的老产物反而留了下来。
 */
export function planRetention(
  entries: readonly ArtifactEntry[],
  policy: RetentionPolicy,
  now: number,
): readonly RetentionEviction[] {
  assertRetentionPolicy(policy);
  const evictions = new Map<ArtifactId, TombstoneReason>();
  const survivors: ArtifactEntry[] = [];

  for (const entry of entries) {
    if (entry.status === 'cleaned') {
      continue;
    }
    if (isEvictable(entry) && expired(entry, policy, now)) {
      evictions.set(entry.artifact.id, ageReason(entry));
      continue;
    }
    survivors.push(entry);
  }

  // 淘汰顺序：**由旧到新**。相同时刻按写入顺序，于是名单是确定的。
  const byAge = [...survivors].sort(
    (left, right) => left.artifact.createdAt - right.artifact.createdAt,
  );
  const drop = (entry: ArtifactEntry, reason: TombstoneReason): void => {
    evictions.set(entry.artifact.id, reason);
    const index = survivors.indexOf(entry);
    if (index >= 0) {
      survivors.splice(index, 1);
    }
  };

  for (const entry of byAge) {
    if (survivors.length <= policy.maxCount) {
      break;
    }
    if (isEvictable(entry)) {
      drop(entry, 'count-limit');
    }
  }

  const totalOf = (): number => survivors.reduce((sum, entry) => sum + entry.artifact.bytes, 0);
  for (const entry of byAge) {
    if (totalOf() <= policy.maxBytes) {
      break;
    }
    if (isEvictable(entry) && evictions.get(entry.artifact.id) === undefined) {
      drop(entry, 'size-limit');
    }
  }

  return [...evictions].map(([id, reason]) => ({ id, reason }));
}

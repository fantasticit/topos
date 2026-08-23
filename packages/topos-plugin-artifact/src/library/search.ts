/**
 * 资料库检索（design D6）。
 *
 * **只在元数据上工作。** 本文件没有任何一处读得到产物内容——不是「没写」，是拿不到：
 * `ArtifactEntry` 在结构上就只有元数据，内容要经定位符另行取回。这条不是性能优化，
 * 而是「资料库对模型可读」这件事能成立的前提：把匹配到的内容一并回给模型，
 * 一次检索就能把上下文灌爆，此后模型连决定要取哪一个的余地都没有。
 *
 * 跨工作区检索一律拒绝（与记忆接缝同一条约束），判定在 `library.ts` 的入口做——
 * 拒绝要发生在读任何记录之前。
 */
import type { ArtifactKind } from '../artifact/types.js';
import { headsOf } from '../artifact/version.js';

import { artifactsOf, type ArtifactEntry } from './records.js';

export interface ArtifactQuery {
  /**
   * 给了就必须与本资料库的工作区一致。**不是筛选条件，是断言**：
   * 不一致即拒绝，而不是返回空——返回空会让越权读起来像「那边什么都没有」。
   */
  readonly workspaceId?: string | undefined;
  /** 子串匹配名称、描述与标签，大小写不敏感。 */
  readonly text?: string | undefined;
  readonly kind?: ArtifactKind | undefined;
  /** **全部命中**才算匹配：标签是收窄条件，不是候选集。 */
  readonly labels?: readonly string[] | undefined;
  readonly runId?: string | undefined;
  readonly sessionId?: string | undefined;
  /** 创建时间下界（含）。 */
  readonly createdAfter?: number | undefined;
  /** 创建时间上界（含）。 */
  readonly createdBefore?: number | undefined;
  /**
   * 展开历史版本，缺省 `false`。
   *
   * 缺省只给每条链的最新一环：一次运行迭代出十几版是常态，默认全列会让用户
   * 找不到「最终是哪个」。展开是显式动作。
   */
  readonly includeHistory?: boolean | undefined;
  /** 是否包含已清理的墓碑，缺省 `true`——「已过期清理」本身就是用户要看到的信息。 */
  readonly includeCleaned?: boolean | undefined;
  readonly limit?: number | undefined;
}

function matchesText(entry: ArtifactEntry, text: string): boolean {
  const needle = text.toLowerCase();
  const artifact = entry.artifact;
  return (
    artifact.name.toLowerCase().includes(needle) ||
    (artifact.description ?? '').toLowerCase().includes(needle) ||
    artifact.labels.some((label) => label.toLowerCase().includes(needle))
  );
}

function matches(entry: ArtifactEntry, query: ArtifactQuery): boolean {
  const artifact = entry.artifact;
  if (query.kind !== undefined && artifact.kind !== query.kind) {
    return false;
  }
  if (query.runId !== undefined && artifact.origin.runId !== query.runId) {
    return false;
  }
  if (query.sessionId !== undefined && artifact.origin.sessionId !== query.sessionId) {
    return false;
  }
  if (query.createdAfter !== undefined && artifact.createdAt < query.createdAfter) {
    return false;
  }
  if (query.createdBefore !== undefined && artifact.createdAt > query.createdBefore) {
    return false;
  }
  if (
    query.labels !== undefined &&
    !query.labels.every((label) => artifact.labels.includes(label))
  ) {
    return false;
  }
  if (query.text !== undefined && query.text !== '' && !matchesText(entry, query.text)) {
    return false;
  }
  return true;
}

/**
 * 筛选 + 定序 + 截断。
 *
 * 定序是**创建时间倒序**：资料库的默认问题是「最近产出了什么」。相同时刻按写入顺序
 * 的倒序，于是同一毫秒内连发的两个产物也有确定的先后，不会随实现的排序算法漂移。
 */
export function filterEntries(
  entries: readonly ArtifactEntry[],
  query: ArtifactQuery = {},
): readonly ArtifactEntry[] {
  const visible =
    query.includeHistory === true
      ? entries
      : (() => {
          const heads = new Set(headsOf(artifactsOf(entries)).map((artifact) => artifact.id));
          return entries.filter((entry) => heads.has(entry.artifact.id));
        })();
  const kept = visible.filter(
    (entry) =>
      (query.includeCleaned !== false || entry.status !== 'cleaned') && matches(entry, query),
  );
  // 先整体反转再按时间稳定排序：相同时刻的记录于是按「后写的在前」排列。
  const ordered = [...kept]
    .reverse()
    .sort((left, right) => right.artifact.createdAt - left.artifact.createdAt);
  return query.limit === undefined ? ordered : ordered.slice(0, Math.max(0, query.limit));
}

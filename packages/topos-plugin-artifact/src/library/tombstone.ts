/**
 * 墓碑：**「已清理」与「不存在」必须可区分**（design D7）。
 *
 * 清理时把索引记录一起删掉省事得多，代价是用户看到的是一个无法解释的空白：
 * 他记得上次有一份报告，现在什么都没有，而系统对此说不出任何话。留下墓碑，
 * 同一个查询就能回答「此产物已过期清理」——**它是一条信息，不是一条错误**。
 *
 * 与之对称的是「不存在」：那意味着标识本身就是错的（拼错、来自别的工作区、
 * 或者从来没有过这份东西）。两者的后续处置完全不同，因此在类型上就分开，
 * 而不是让调用方去比对某个可空字段。
 */
import type { ArtifactId, ArtifactTombstoneRecord, TombstoneReason } from '../artifact/types.js';

import type { ArtifactEntry } from './records.js';

/** 查一个标识的结局。三分支穷尽，调用方不必猜。 */
export type ArtifactLookup =
  | { readonly kind: 'available'; readonly entry: ArtifactEntry }
  | { readonly kind: 'cleaned'; readonly entry: ArtifactEntry }
  | { readonly kind: 'missing'; readonly id: ArtifactId };

export function lookupOf(id: ArtifactId, entry: ArtifactEntry | undefined): ArtifactLookup {
  if (entry === undefined) {
    return { kind: 'missing', id };
  }
  return entry.status === 'cleaned' ? { kind: 'cleaned', entry } : { kind: 'available', entry };
}

export function tombstoneRecord(
  id: ArtifactId,
  at: number,
  reason: TombstoneReason,
): ArtifactTombstoneRecord {
  return { op: 'tombstone', id, at, reason };
}

/** 清理原因的人类说法。**没有兜底分支**：新增原因时编译当场失败，而不是显示成空白。 */
const REASON_TEXT: Readonly<Record<TombstoneReason, string>> = {
  expired: '超过保留期限',
  'superseded-expired': '作为被取代的历史版本超过其（更短的）保留期限',
  'count-limit': '工作区产物数量超过上限，按时间淘汰',
  'size-limit': '工作区产物总大小超过上限，按时间淘汰',
  removed: '被显式删除',
};

/**
 * 把结局说成一句人话。
 *
 * 这句话是「已清理 ≠ 不存在」在界面上唯一的落点：命令行与 Web 宿主都拿它去解释
 * 一次取不到内容的请求，因此措辞里必须同时有**发生了什么**与**为什么**。
 */
export function explainLookup(lookup: ArtifactLookup): string {
  if (lookup.kind === 'missing') {
    return `产物 ${lookup.id} 不存在：这个标识在本工作区的资料库里从未出现过。`;
  }
  if (lookup.kind === 'cleaned') {
    const reason = lookup.entry.cleanReason;
    const at = lookup.entry.cleanedAt;
    return (
      `产物 ${lookup.entry.artifact.id}（${lookup.entry.artifact.name}）已过期清理：` +
      `${reason === undefined ? '按保留策略清理' : REASON_TEXT[reason]}` +
      `${at === undefined ? '' : `，清理于 ${new Date(at).toISOString()}`}。` +
      '元数据仍在资料库中，内容已不可取回。'
    );
  }
  return `产物 ${lookup.entry.artifact.id}（${lookup.entry.artifact.name}）可用。`;
}

import { truncatedHeadOf } from '../store/spill.js';
import type { SessionEvent } from './types.js';
import type { StoredRecord } from '../store/types.js';
import { canonicalSessionEventDigest } from './projection-materialization.js';
import type { HistoricalSummary, SourceArchive, SourceRef } from './view-types.js';

/** 收据是机械表示，不能由摘要器改写用户约束。 */
export function userReceiptOf(
  record: StoredRecord<Extract<SessionEvent, { type: 'user.message' }>>,
  archive: SourceArchive,
): string {
  const body = record.value.text;
  const head = truncatedHeadOf(body, 320);
  const tail = body.slice(-240).replace(/^[\uDC00-\uDFFF]/u, '');
  const time = record.value.at === undefined ? '原记录未记时间' : String(record.value.at);
  return (
    `[用户原文已折叠；原始消息 ${record.seq}，${time}。全文 ${archive.bytes} 字节/${body.length} 码元，` +
    `来源哈希 ${canonicalSessionEventDigest(record.value)}，全文引用 ${archive.locator}，字节范围 [0,${archive.bytes})。` +
    `下列首尾预览不代表完整要求；涉及早期约束时先检索并读取原文核实。]\n${head}\n[…原文中段已省略…]\n${tail}`
  );
}

export function segmentReceiptOf(
  sources: readonly SourceRef[],
  archive: SourceArchive,
  summary?: HistoricalSummary,
): string {
  const header = `[已结束的历史片段；来源 ${sources[0]?.seq} 至 ${sources.at(-1)?.seq}，共 ${sources.length} 条（具体来源以归档为准）。原文引用 ${archive.locator}，${archive.bytes} 字节。此记录仅陈述历史，不发布当前待办，不应据此重复执行操作。]`;
  if (summary === undefined) {
    return header;
  }
  const facts = summary.facts;
  return `${header}\n历史目标：${facts.historicalGoal}\n历史决定：${JSON.stringify(facts.decisions)}\n历史观察：${JSON.stringify(facts.observations)}\n历史假设（未确认）：${JSON.stringify(facts.assumptions)}`;
}

import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * 「回到底部」按钮上未读条数（U05）的计数单位：**一轮回复**。
 *
 * 一轮回复的标识取最后一条用户消息之后的第一行——这一轮持续输出时它不变，于是同一轮
 * 长出再多内容也只算 1 条；用户又说了一句、新的一轮开始，标识才换。末行就是用户消息
 * （新一轮还没有任何一帧）时没有回复可计，返回 `undefined`。
 */
export function latestReplyKeyOf(rows: readonly GuiRow[]): string | undefined {
  let at = rows.length - 1;
  while (at >= 0 && rows[at]?.role !== 'user') {
    at -= 1;
  }
  return rows[at + 1]?.id;
}

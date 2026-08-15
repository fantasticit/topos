/**
 * 瞬时区：通知与运行指示所在的那一带（design D4 第 4 条）。
 *
 * 它夹在对话区与输入框之间，**整个不进静态区**。这条归属是本文件存在的唯一理由：
 *
 * 实测里最刺眼的一处，是一条「端点没有回传用量里的 cacheWriteTokens」的提醒
 * 直接冻进了对话流——那句话两百来字，在八十列的终端上占掉八行，糊在模型的回答
 * 中间，把「模型说了什么」整个淹掉。而它说的根本不是这场对话的事，是**这个端点
 * 的一个属性**。属性该待在状态那一侧，不该混进历史。
 *
 * 于是两条形态纪律：
 *
 *  1. **一条通知就是一行。** 换行压成空格、超出的部分截断——瞬时区在输入框
 *     **上方**，它长高多少，输入框与状态栏就被顶走多少。全文不会丢：通知帧照常
 *     落进会话日志，`topos replay` 拿得到。
 *  2. **码附在末尾且暗色。** 它是给程序看的（也是给人去搜的），不该与正文争眼睛。
 */
import { Box, Text } from 'ink';
import type { ReactElement } from 'react';

import { NOTE_BADGES, badgeSymbol } from './theme.js';
import type { TransientNotice } from './types.js';

/**
 * 一条通知的可读形态：**压成一行**。
 *
 * 纯函数，因此"两百字的提醒会不会又变成八行"这件事不必渲染整棵树才验得出来。
 */
export function noticeLine(notice: TransientNotice): string {
  const text = notice.text.replace(/\s+/gu, ' ').trim();
  return notice.code === undefined || notice.code === '' ? text : `${text} [${notice.code}]`;
}

function NoticeRow({
  notice,
  ascii,
}: {
  readonly notice: TransientNotice;
  readonly ascii: boolean;
}): ReactElement {
  const badge = NOTE_BADGES[notice.level];
  // `wrap="truncate"` 是那条"一条通知就是一行"的兜底：正文里没有换行了，
  // 但一行本身仍可能比终端宽——截断由 ink 按真实列宽做，比在这里猜一个字数准。
  return (
    <Text wrap="truncate" dimColor>
      <Text color={badge.color}>{badgeSymbol(badge, ascii)} </Text>
      {noticeLine(notice)}
    </Text>
  );
}

/**
 * 瞬时区的通知面板。
 *
 * 一条都没有时**整个不存在**（返回 `null` 而不是一个空 `Box`）：空盒子在 ink 里
 * 仍然占一行，而瞬时区多占的每一行都是从输入框那里抢来的。
 */
export function NoticePanel({
  notices,
  ascii,
}: {
  readonly notices: readonly TransientNotice[];
  readonly ascii: boolean;
}): ReactElement | null {
  if (notices.length === 0) {
    return null;
  }
  return (
    <Box flexDirection="column">
      {notices.map((notice) => (
        <NoticeRow key={notice.key} notice={notice} ascii={ascii} />
      ))}
    </Box>
  );
}

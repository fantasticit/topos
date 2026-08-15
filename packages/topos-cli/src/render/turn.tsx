/**
 * 一轮的两端：用户说的那句话，与这一轮的收尾。
 *
 * **用户那句话是一条整行高亮的横带，不是一个方框**（design D4 第 2 条）。
 *
 * 成功结局（`运行结束 · token`）**不渲染**：轮次边界已由用户行的 `marginTop` 承担，
 * 而 token 行无法点击、也不能展开，钉在对话里只是噪声。失败 / 中止 / 伪成功仍画出——
 * 那些是人下一步动作依赖的信号。
 */
import { Box, Text } from 'ink';
import type { ReactElement } from 'react';

import { MetaRow } from './meta-row.js';
import { INPUT_GLYPHS, LAYOUT, RUN_BADGES, USER_ROW, badgeSymbol } from './theme.js';
import type { FrozenTurn } from './types.js';

function PromptBlock({
  text,
  ascii,
}: {
  readonly text: string;
  readonly ascii: boolean;
}): ReactElement {
  const glyph = ascii ? INPUT_GLYPHS.prompt.ascii : INPUT_GLYPHS.prompt.glyph;
  return (
    <Box
      width="100%"
      backgroundColor={USER_ROW.background}
      paddingX={1}
      marginTop={LAYOUT.userRowMarginTop}
    >
      <Text color={USER_ROW.foreground} bold={true}>
        {glyph} {text}
      </Text>
    </Box>
  );
}

/** 非成功收尾：只报结局标签，不再跟一串 token（那是状态栏的事）。 */
function OutcomeLine({
  turn,
  ascii,
}: {
  readonly turn: FrozenTurn;
  readonly ascii: boolean;
}): ReactElement {
  if (turn.outcome === undefined) {
    return <MetaRow>— 这一轮没有收到终态</MetaRow>;
  }
  const badge = RUN_BADGES[turn.outcome];
  return (
    <MetaRow>
      {badgeSymbol(badge, ascii)} {badge.label}
    </MetaRow>
  );
}

export function FrozenTurnRow({
  turn,
  ascii,
}: {
  readonly turn: FrozenTurn;
  readonly ascii: boolean;
}): ReactElement | null {
  if (turn.role === 'prompt') {
    return <PromptBlock text={turn.text} ascii={ascii} />;
  }
  // 成功收尾静默：对话区只留人说的 / 模型说的 / 工具动作。
  if (turn.outcome === 'ok') {
    return null;
  }
  return <OutcomeLine turn={turn} ascii={ascii} />;
}

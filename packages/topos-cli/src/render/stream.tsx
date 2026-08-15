/**
 * 文本与思考的流式呈现。
 *
 * 正式回答走主轴 + 轻量 Markdown。思考通道**完全不呈现**：终端里没有可点击展开，
 * 折叠行（`▸ 思考 (N 字，折叠)`）只占位、帮不上忙，还把答案和下一轮用户输入挤在一起。
 * 思考仍进会话日志，需要时用 replay；界面不再展示。
 */
import { Box, Text } from 'ink';
import type { ReactElement } from 'react';

import { MainRow, MetaRow } from './meta-row.js';
import { MarkdownLine } from './markdown-line.js';
import { INPUT_GLYPHS, LAYOUT, NOTE_BADGES, badgeSymbol } from './theme.js';
import type { ActiveSegment, FrozenNote, FrozenText } from './types.js';

interface AsciiProps {
  readonly ascii: boolean;
}

/**
 * 助手说的一段话：**带前缀符**，整块走主轴 gutter；正文走轻量 Markdown。
 *
 * `marginTop`：与上一块（通常是用户行）隔开一行。
 */
function AnswerBlock({ text, ascii }: AsciiProps & { readonly text: string }): ReactElement {
  const glyph = ascii ? INPUT_GLYPHS.answer.ascii : INPUT_GLYPHS.answer.glyph;
  const lines = text.split('\n');
  return (
    <Box flexDirection="column" marginTop={LAYOUT.answerMarginTop}>
      {lines.map((line, index) => (
        <MainRow key={`a-${String(index)}`}>
          {index === 0 ? <Text color="green">{glyph} </Text> : <Text>{'  '}</Text>}
          <MarkdownLine text={line} />
        </MainRow>
      ))}
    </Box>
  );
}

/** 一段已冻结的文本。思考通道不画。 */
export function FrozenTextBlock({
  block,
  ascii,
}: AsciiProps & { readonly block: FrozenText; readonly expanded: boolean }): ReactElement | null {
  if (block.channel === 'reasoning') {
    return null;
  }
  return <AnswerBlock text={block.text} ascii={ascii} />;
}

/** 一条通知。级别决定符号；整行走次要样式。 */
export function FrozenNoteRow({
  note,
  ascii,
}: AsciiProps & { readonly note: FrozenNote }): ReactElement {
  const badge = NOTE_BADGES[note.level];
  const code = note.code === undefined ? '' : ` [${note.code}]`;
  return (
    <MetaRow>
      {badgeSymbol(badge, ascii)} {note.text}
      {code}
    </MetaRow>
  );
}

/** 尚未收尾的文本段。思考通道不画。 */
export function ActiveSegmentBlock({
  segment,
  ascii,
}: AsciiProps & {
  readonly segment: ActiveSegment;
  readonly expanded: boolean;
}): ReactElement | null {
  if (segment.channel === 'reasoning') {
    return null;
  }
  return <AnswerBlock text={segment.text} ascii={ascii} />;
}

/** 活跃文本面板：每个通道至多一段；思考被过滤掉后可能为空。 */
export function ActiveStreamPanel({
  segments,
  expanded,
  ascii,
}: AsciiProps & {
  readonly segments: readonly ActiveSegment[];
  readonly expanded: boolean;
}): ReactElement | null {
  const visible = segments.filter((segment) => segment.channel !== 'reasoning');
  if (visible.length === 0) {
    return null;
  }
  return (
    <Box flexDirection="column">
      {visible.map((segment) => (
        <ActiveSegmentBlock
          key={segment.channel}
          segment={segment}
          expanded={expanded}
          ascii={ascii}
        />
      ))}
    </Box>
  );
}

/**
 * 工具行（design D3）。
 *
 * **一次调用一行，按 `callId` 定位。** 成功时只留「符号 · 名 · 短入参 · 耗时」，
 * 不挂折叠摘要、不把 content JSON 摊开——否则对话区就是日志墙（实测 Write 一次
 * 能糊掉半屏 HTML）。失败才露出输出摘要，因为那时人要看原因。
 */
import { Box, Text } from 'ink';
import type { ReactElement } from 'react';

import { collapseOutput, progressText } from './collapse.js';
import { MainRow } from './meta-row.js';
import {
  INPUT_GLYPHS,
  LAYOUT,
  PROGRESS_GLYPH,
  RUNNING_BADGE,
  TOOL_BADGES,
  badgeSymbol,
  categorySymbol,
} from './theme.js';
import type { ActiveTool, FrozenTool } from './types.js';

interface ToolRowProps {
  readonly ascii: boolean;
}

function Detail({ detail }: { readonly detail: string | undefined }): ReactElement | null {
  if (detail === undefined || detail === '') {
    return null;
  }
  return <Text dimColor> {detail}</Text>;
}

/**
 * 折叠行：仅失败 / 非 ok 时出现。
 *
 * 成功调用的输出默认不占对话区；需要时 Ctrl+O 仍可展开最近一条（见 ExpandedOutputPanel）。
 */
function CollapsedLine({
  tool,
  ascii,
}: ToolRowProps & { readonly tool: FrozenTool }): ReactElement | null {
  if (tool.outcome === 'ok') {
    return null;
  }
  const collapsed = collapseOutput({ lines: tool.outputLines, recent: tool.outputRecent });
  if (collapsed === undefined) {
    return null;
  }
  const glyph = ascii ? INPUT_GLYPHS.collapsed.ascii : INPUT_GLYPHS.collapsed.glyph;
  return (
    <Box marginLeft={LAYOUT.metaGutter}>
      <Text dimColor>
        {glyph} {collapsed.summary} （另隐藏 {collapsed.hiddenLines} 行，Ctrl+O 展开）
      </Text>
    </Box>
  );
}

/** 已结算的一行。成功整行暗色；失败保留结局色。 */
export function FrozenToolRow({
  tool,
  ascii,
}: ToolRowProps & { readonly tool: FrozenTool }): ReactElement {
  const badge = TOOL_BADGES[tool.outcome];
  const ok = tool.outcome === 'ok';
  return (
    <Box flexDirection="column">
      <MainRow>
        {ok ? (
          <Text dimColor>{badgeSymbol(badge, ascii)} </Text>
        ) : (
          <Text color={badge.color}>{badgeSymbol(badge, ascii)} </Text>
        )}
        <Text dimColor>
          {categorySymbol(tool.category, ascii)} {tool.name}
        </Text>
        <Detail detail={tool.detail} />
        {tool.durationMs === undefined ? null : <Text dimColor> {tool.durationMs}ms</Text>}
        {ok ? null : <Text color={badge.color}> {badge.label}</Text>}
      </MainRow>
      <CollapsedLine tool={tool} ascii={ascii} />
    </Box>
  );
}

/**
 * 展开面板：把最近一条被折叠的输出摊开（活跃区，不改静态区）。
 */
export function ExpandedOutputPanel({
  tool,
}: {
  readonly tool: FrozenTool | undefined;
}): ReactElement | null {
  const collapsed =
    tool === undefined
      ? undefined
      : collapseOutput({ lines: tool.outputLines, recent: tool.outputRecent });
  if (tool === undefined || collapsed === undefined) {
    return null;
  }
  return (
    <Box flexDirection="column" marginTop={1} marginLeft={LAYOUT.metaGutter}>
      <Text dimColor>
        {tool.name} 的输出（共 {tool.outputLines} 行
        {collapsed.truncated ? `，只留了最近 ${collapsed.recent.length} 行` : ''}，Ctrl+O 收起）
      </Text>
      {collapsed.recent.map((line, index) => (
        <Text key={`${tool.callId}-${String(index)}`} dimColor>
          {line}
        </Text>
      ))}
    </Box>
  );
}

function Progress({
  tool,
  ascii,
}: ToolRowProps & { readonly tool: ActiveTool }): ReactElement | null {
  const progress = progressText({ line: tool.progress, tail: tool.progressTail });
  if (progress === undefined || progress === '') {
    return null;
  }
  const glyph = ascii ? PROGRESS_GLYPH.ascii : PROGRESS_GLYPH.glyph;
  return (
    <Box marginLeft={LAYOUT.metaGutter}>
      <Text dimColor>
        {glyph} {progress}
      </Text>
    </Box>
  );
}

/** 在飞的一行：短，不重复「运行中」长标签（符号色已够）。 */
export function ActiveToolRow({
  tool,
  ascii,
}: ToolRowProps & { readonly tool: ActiveTool }): ReactElement {
  return (
    <Box flexDirection="column">
      <MainRow>
        <Text color={RUNNING_BADGE.color}>{badgeSymbol(RUNNING_BADGE, ascii)} </Text>
        <Text dimColor>
          {categorySymbol(tool.category, ascii)} {tool.name}
        </Text>
        <Detail detail={tool.detail} />
      </MainRow>
      <Progress tool={tool} ascii={ascii} />
    </Box>
  );
}

export function ActiveToolPanel({
  tools,
  ascii,
}: ToolRowProps & { readonly tools: readonly ActiveTool[] }): ReactElement | null {
  if (tools.length === 0) {
    return null;
  }
  return (
    <Box flexDirection="column">
      {tools.map((tool) => (
        <ActiveToolRow key={tool.callId} tool={tool} ascii={ascii} />
      ))}
    </Box>
  );
}

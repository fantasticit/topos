import { Box, Text } from 'ink';
import type { ReactElement } from 'react';
import { PLUGIN_PREVIEW_LINES, PLUGIN_EXPAND_LINES } from './plugin-lines.js';
import type { FrozenPluginLines } from './types.js';
import { LAYOUT, NOTE_BADGES, TOOL_BADGES } from './theme.js';

export function FrozenPluginLinesRow({
  presentation,
}: {
  readonly presentation: FrozenPluginLines;
  readonly ascii: boolean;
}): ReactElement {
  const hidden = Math.max(0, presentation.lines.length - PLUGIN_PREVIEW_LINES);
  return (
    <Box flexDirection="column" marginLeft={LAYOUT.gutter}>
      {presentation.lines.slice(0, PLUGIN_PREVIEW_LINES).map((line, index) => (
        <Text
          key={index}
          dimColor={line.tone === 'muted'}
          {...(line.tone === 'warning' ? { color: NOTE_BADGES.warn.color } : {})}
          {...(line.tone === 'success' ? { color: TOOL_BADGES.ok.color } : {})}
        >
          {line.text}
        </Text>
      ))}
      {hidden === 0 ? null : <Text dimColor>另隐藏 {hidden} 行，Ctrl+O 展开</Text>}
    </Box>
  );
}

export function ExpandedPluginLinesPanel({
  presentation,
}: {
  readonly presentation: FrozenPluginLines | undefined;
}): ReactElement | null {
  if (presentation === undefined || presentation.lines.length <= PLUGIN_PREVIEW_LINES) {
    return null;
  }
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text dimColor>完整内容（共 {presentation.lines.length} 行，Ctrl+O 收起）</Text>
      {presentation.lines.slice(0, PLUGIN_EXPAND_LINES).map((line, index) => (
        <Text key={index} dimColor={line.tone === 'muted'}>
          {line.text}
        </Text>
      ))}
    </Box>
  );
}

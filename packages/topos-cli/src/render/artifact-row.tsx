/**
 * 产出行的 ink 呈现（design D10）。
 *
 * ```
 * ◫ 已产出  report.md  2.4 MB
 *    › topos artifact get a3f9c1 -o .
 *    <!DOCTYPE html>
 *    …
 *    ⋯ 另隐藏 N 行，Ctrl+O 展开
 * ```
 *
 * 取回命令独占一行以便整行复制。摘录默认只露几行；超出的用 Ctrl+O 在活跃区摊开，
 * 不改静态区（与工具输出折叠同一套键）。
 */
import { Box, Text } from 'ink';
import type { ReactElement } from 'react';

import {
  EXCERPT_EXPAND_LINES,
  EXCERPT_LINES,
  artifactGetCommand,
  excerptLineCount,
  excerptLines,
  formatBytes,
} from './artifact.js';
import { MainRow } from './meta-row.js';
import { ARTIFACT_BADGE, INPUT_GLYPHS, LAYOUT, PROGRESS_GLYPH, badgeSymbol } from './theme.js';
import type { FrozenArtifact } from './types.js';

export { EXCERPT_EXPAND_LINES, EXCERPT_LINES } from './artifact.js';

export function FrozenArtifactRow({
  artifact,
  ascii,
}: {
  readonly artifact: FrozenArtifact;
  readonly ascii: boolean;
}): ReactElement {
  const arrow = ascii ? PROGRESS_GLYPH.ascii : PROGRESS_GLYPH.glyph;
  const collapse = ascii ? INPUT_GLYPHS.collapsed.ascii : INPUT_GLYPHS.collapsed.glyph;
  const labels = artifact.labels.length === 0 ? null : ` [${artifact.labels.join(' ')}]`;
  const preview = excerptLines(artifact.excerpt, EXCERPT_LINES);
  const total = excerptLineCount(artifact.excerpt);
  const hidden = Math.max(total - preview.length, 0);

  return (
    <Box flexDirection="column">
      <MainRow>
        <Text color={ARTIFACT_BADGE.color}>
          {badgeSymbol(ARTIFACT_BADGE, ascii)} {ARTIFACT_BADGE.label}{' '}
        </Text>
        <Text>{artifact.name}</Text>
        <Text dimColor>
          {'  '}
          {formatBytes(artifact.bytes)} · {artifact.category}
          {labels}
        </Text>
      </MainRow>
      <MainRow>
        <Text color={ARTIFACT_BADGE.color}>
          {'  '}
          {arrow} {artifactGetCommand(artifact.id)}
        </Text>
      </MainRow>
      {preview.map((line, index) => (
        <Text dimColor key={`${artifact.id}-excerpt-${String(index)}`}>
          {'     '}
          {line}
        </Text>
      ))}
      {hidden === 0 ? null : (
        <Box marginLeft={LAYOUT.metaGutter}>
          <Text dimColor>
            {collapse} 另隐藏 {hidden} 行，Ctrl+O 展开
          </Text>
        </Box>
      )}
    </Box>
  );
}

/** 活跃区：摊开最近一条被截断的产出摘录。 */
export function ExpandedArtifactPanel({
  artifact,
}: {
  readonly artifact: FrozenArtifact | undefined;
}): ReactElement | null {
  if (artifact === undefined) {
    return null;
  }
  const total = excerptLineCount(artifact.excerpt);
  if (total <= EXCERPT_LINES) {
    return null;
  }
  const lines = excerptLines(artifact.excerpt, EXCERPT_EXPAND_LINES);
  const truncated = total > lines.length;
  return (
    <Box flexDirection="column" marginTop={1} marginLeft={LAYOUT.metaGutter}>
      <Text dimColor>
        {artifact.name} 的摘录（共 {total} 行{truncated ? `，只留了最近 ${lines.length} 行` : ''}
        ，Ctrl+O 收起）
      </Text>
      {lines.map((line, index) => (
        <Text key={`${artifact.id}-expand-${String(index)}`} dimColor>
          {line}
        </Text>
      ))}
    </Box>
  );
}

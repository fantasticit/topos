/** CLI 仅保留显示上限；共享纯格式属于 Artifact owner。 */
import {
  artifactHeadline,
  excerptLines,
  formatBytes,
  supersededText,
} from '@topos/plugin-artifact';

export { artifactHeadline, excerptLines, formatBytes, supersededText };

export const EXCERPT_LINES = 3;
export const EXCERPT_EXPAND_LINES = 40;

export function excerptLineCount(excerpt: string | undefined): number {
  return excerptLines(excerpt, Number.MAX_SAFE_INTEGER).length;
}

import type { TranscriptBlock } from '@/features/conversation/model/transcript/transcript-types.js';
import styles from './app-transcript.module.css';
const atOf = (block: TranscriptBlock | undefined) =>
  block?.kind === 'user' ? block.row.at : block?.rows.find((row) => row.at !== undefined)?.at;

export function MessageTimeSeparator({
  blocks,
  index,
}: {
  blocks: readonly TranscriptBlock[];
  index: number;
}) {
  const at = atOf(blocks[index]);
  const previous = atOf(blocks[index - 1]);
  if (at === undefined || (previous !== undefined && at - previous < 300000)) {
    return null;
  }
  return (
    <time className={styles.timeSeparator} dateTime={new Date(at).toISOString()}>
      {new Intl.DateTimeFormat(document.documentElement.lang || 'zh-CN', {
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(at)}
    </time>
  );
}

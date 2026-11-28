import type { TranscriptBlock } from '@/features/conversation/model/transcript/transcript-types.js';
import { useSessionIdentity } from '../session-presentation-context.js';
import styles from './app-transcript.module.css';
const atOf = (block: TranscriptBlock | undefined) =>
  block?.kind === 'user' ? block.row.at : block?.rows[0]?.at;

export function MessageTimeSeparator({
  blocks,
  index,
}: {
  blocks: readonly TranscriptBlock[];
  index: number;
}) {
  const identity = useSessionIdentity();
  const at = atOf(blocks[index]);
  const previous = atOf(blocks[index - 1]);
  if (!identity || at === undefined || (previous !== undefined && at - previous < 300000)) {
    return null;
  }
  return (
    <time className={styles.timeSeparator} dateTime={new Date(at).toISOString()}>
      {new Intl.DateTimeFormat(document.documentElement.lang || 'zh-CN', {
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(at)}
    </time>
  );
}

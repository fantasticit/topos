import type { WorkTrees } from '@/features/conversation/model/index.js';
import { emptyTranscript, type TranscriptState } from '@/features/conversation/model/index.js';
import type { WorkItemView } from '@topos/plugin-work/wire';

/**
 * 当前会话那棵工作项树。**与 `transcript` 同一个键空间、同一条取法**——两份记录分两处
 * 取的话迟早对不上，而对不上的形态是活动面板说「三项在跑」、转录里一项都没有。
 *
 * 没有这条会话就是空树：那时活动面板退化成只有转录那一半（见 `ShellProps.workTree`）。
 */
export function workTreeOf(trees: WorkTrees, sessionId: string | null): readonly WorkItemView[] {
  return sessionId === null ? [] : (trees[sessionId] ?? []);
}

export function transcriptOf(
  transcripts: Readonly<Record<string, TranscriptState>>,
  sessionId: string | null,
  provided: TranscriptState | undefined,
): TranscriptState {
  return (sessionId === null ? undefined : transcripts[sessionId]) ?? provided ?? emptyTranscript();
}

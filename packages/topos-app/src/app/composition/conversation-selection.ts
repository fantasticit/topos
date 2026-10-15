import { emptyTranscript, type TranscriptState } from '@/features/conversation/model/index.js';

export function transcriptOf(
  transcripts: Readonly<Record<string, TranscriptState>>,
  sessionId: string | null,
  provided: TranscriptState | undefined,
): TranscriptState {
  return (sessionId === null ? undefined : transcripts[sessionId]) ?? provided ?? emptyTranscript();
}

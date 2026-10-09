import type { ReactNode } from 'react';

import { type UiSession } from '@/features/conversation/model/session.js';
import { transcriptFilesOf } from '@/features/conversation/model/session-files.js';
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';

import { pendingOf, sessionOf } from './fixtures.js';

export interface Stage {
  readonly label?: string;
  readonly node: ReactNode;
}

export interface Section {
  readonly no: string;
  readonly id: string;
  readonly title: string;
  readonly note: ReactNode;
  readonly stages: readonly Stage[];
}

/** 一段真实转录：走的是 app 里那个 `TranscriptPane`，不是复刻件。 */
export function Pane(props: {
  rows: readonly GuiRow[];
  phase?: UiSession['phase'];
  pending?: readonly string[];
  outcomes?: UiSession['requestOutcomes'];
  library?: readonly LibraryRow[];
}) {
  const session = sessionOf({
    phase: props.phase ?? 'idle',
    pendingRequests: pendingOf(props.pending ?? []),
    requestOutcomes: props.outcomes ?? {},
  });
  return (
    <TranscriptPane
      transcript={{ rows: props.rows, lastSeq: 0, seen: new Set<string>() }}
      session={session}
      files={transcriptFilesOf(props.library ?? [], session.sessionId)}
      onOpenLibrary={() => undefined}
      onOpenFile={() => undefined}
    />
  );
}

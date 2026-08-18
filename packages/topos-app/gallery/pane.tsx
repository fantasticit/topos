import type { ReactNode } from 'react';

import { TranscriptPane } from '@/AppTranscript.js';
import type { UiSession } from '@/app-state.js';
import type { LibraryRow } from '@/live-state.js';
import type { GuiRow } from '@/transcript-model.js';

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
      transcript={{ rows: props.rows, lastSeq: 0, seen: new Set<number>() }}
      session={session}
      library={props.library ?? []}
      onOpenLibrary={() => undefined}
      onOpenFile={() => undefined}
    />
  );
}

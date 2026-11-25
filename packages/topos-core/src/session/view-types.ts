import type { ModelUsage } from '../model/types.js';

export interface SourceRef {
  readonly seq: number;
  readonly digest: string;
}

export interface SourceArchive {
  readonly locator: string;
  readonly bytes: number;
}

export interface HistoricalSummary {
  readonly strategy: 'raw-segment';
  readonly depth: 1;
  readonly model: string;
  readonly instructionVersion: string;
  readonly usage?: ModelUsage;
  readonly facts: {
    readonly historicalGoal: string;
    readonly decisions: readonly string[];
    readonly observations: readonly string[];
    readonly assumptions: readonly string[];
  };
}

export type ViewEdit =
  | {
      readonly kind: 'user';
      readonly sources: readonly SourceRef[];
      readonly text: string;
      readonly archive: SourceArchive;
      readonly length: number;
    }
  | {
      readonly kind: 'segment';
      readonly sources: readonly SourceRef[];
      readonly text: string;
      readonly archive: SourceArchive;
      readonly summary?: HistoricalSummary;
    }
  | { readonly kind: 'restore'; readonly sources: readonly SourceRef[] }
  | {
      readonly kind: 'map';
      readonly sources: readonly SourceRef[];
      readonly archive: SourceArchive;
    };

export interface ViewCommitEvent {
  readonly type: 'session.view-commit';
  readonly version: 1;
  readonly sourceSessionId: string;
  readonly baseThroughSeq: number;
  readonly audience?: Readonly<Record<string, string>>;
  readonly edits: readonly ViewEdit[];
  readonly at?: number;
  readonly durationMs?: number;
}

export type SourceRepresentation =
  'original' | 'equivalent' | 'partial' | 'summarized' | 'hidden' | 'superseded';
export interface SourceVisibility {
  readonly digest: string;
  readonly representation: SourceRepresentation;
  readonly viewSeq: number;
}

import type { TokenTotals } from '@topos/core/observability';

export interface UsageQuery {
  readonly workspaceId?: string;
  readonly sessionId?: string;
  readonly sourceKey?: string;
  readonly modelKey?: string;
  readonly range: 'all' | '30d' | '7d' | 'today' | { readonly day: string };
  readonly timeZone: string;
  readonly pageSize: number;
  readonly cursor?: string;
}

export interface UsageRow {
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly settledSeq: number | null;
  readonly settledAt: number | null;
  readonly model: string | null;
  readonly profileId: string | null;
  readonly source: {
    readonly key: string | null;
    readonly title: string | null;
    readonly provenance: 'recorded' | 'unknown';
  };
  readonly status: string | null;
  readonly requests: number | null;
  readonly tokens: TokenTotals | null;
  readonly quality: 'unknown';
  readonly title?: string;
}

export interface UsageIssue {
  readonly code:
    | 'unreadable'
    | 'unsettled'
    | 'date-unknown'
    | 'source-unknown'
    | 'duplicate-conflict'
    | 'quality-unknown'
    | 'attribution-unknown';
  readonly count: number;
  readonly workspaceId?: string;
  readonly sessionId?: string;
}

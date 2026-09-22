import type { BlobRef } from '@topos/core';
import type { ProviderUsage } from './ports.js';

export interface ContinuationRecord {
  readonly id: string;
  readonly at: number;
  readonly sourceSessionId: string;
  readonly sourceGeneration: number;
  readonly completedTurns: number;
  readonly coveredThroughSeq: number;
  readonly status: 'summarizing' | 'ready' | 'fallback';
  readonly summary?: BlobRef;
  readonly previousSummary?: BlobRef;
  readonly usage?: ProviderUsage;
  readonly reason: 'capacity' | 'periodic' | 'input-budget' | 'recovery';
  readonly error?: string;
}

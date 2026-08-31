import type { SummonRef } from '@topos/core/protocol';
import type { SummonCard } from './summon-catalog.js';

export interface SummonPort {
  readonly experts: readonly SummonCard[];
  readonly teams: readonly SummonCard[];
  readonly summoned: SummonRef | null;
  readonly onOpen?: (() => void) | undefined;
  readonly onSummon?: ((ref: SummonRef) => void) | undefined;
  readonly onClear?: (() => void) | undefined;
}

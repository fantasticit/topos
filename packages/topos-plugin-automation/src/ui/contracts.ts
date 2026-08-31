import type { SummonKind } from '@topos/core/protocol';
import type { AutomationSnapshot } from './automation-view.js';

export interface AutomationBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  attach?(sessionId: string, fromSeq?: number): void;
  subscribe?(listener: (envelope: unknown) => void): () => void;
  close?(): void;
  readonly closed?: Promise<void>;
}

export interface ListedWorkspace {
  readonly id: string;
  readonly name: string;
}

export interface ListedModel {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly apiKeySet?: boolean | undefined;
}

export interface LaunchpadAsset {
  readonly kind: 'expert' | 'skill';
  readonly id: string;
  readonly workspaceId: string;
  readonly summary?: string | undefined;
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
}

export interface SummonCard {
  readonly kind: SummonKind;
  readonly id: string;
  readonly lead: string;
  readonly description?: string | undefined;
  readonly members: readonly string[];
  readonly skills: readonly string[];
  readonly source: 'package' | 'team-md';
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
}

export interface CapabilityRow {
  readonly id: string;
  readonly enabled: boolean;
}

export type AutomationLiveAction =
  | { readonly type: 'hydrate'; readonly automation: AutomationSnapshot }
  | { readonly type: 'error'; readonly message: string };

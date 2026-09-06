import type {
  AppearanceSnapshot,
  PreferenceAction,
} from '@/features/preferences/model/preferences-state.js';
import type { AgentEnvelope } from '@/platform/host/contracts/client-envelope.js';
export interface PreferenceService {
  readonly pullAppearance: (
    dispatch: (action: PreferenceAction) => void,
  ) => Promise<{ listed: readonly string[] }>;
  readonly adoptAppearance: (
    dispatch: (action: PreferenceAction) => void,
  ) => Promise<{ listed: readonly string[] }>;
  readonly pushAppearance: (state: AppearanceSnapshot) => Promise<void>;
  readonly subscribe: (listener: (envelope: AgentEnvelope) => void) => () => void;
}

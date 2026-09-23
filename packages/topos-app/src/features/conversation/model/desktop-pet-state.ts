import type { UiSession } from '@/features/conversation/model/session.js';

export type DesktopPetStableState = 'idle' | 'working' | 'attention' | 'error';
export type DesktopPetVisualState = DesktopPetStableState | 'celebrate' | 'greet';

export interface DesktopPetState {
  readonly stable: DesktopPetStableState;
  readonly visual: DesktopPetVisualState;
}

export type DesktopPetAction =
  | { readonly type: 'phase-changed'; readonly phase: UiSession['phase'] | undefined }
  | { readonly type: 'interacted' }
  | { readonly type: 'motion-finished' };

export function stableDesktopPetState(
  phase: UiSession['phase'] | undefined,
): DesktopPetStableState {
  if (phase === 'running' || phase === 'queued') {
    return 'working';
  }
  if (phase === 'needs-input') {
    return 'attention';
  }
  return phase === 'error' ? 'error' : 'idle';
}

export function initialDesktopPetState(phase: UiSession['phase'] | undefined): DesktopPetState {
  const stable = stableDesktopPetState(phase);
  return { stable, visual: stable };
}

export function reduceDesktopPetState(
  state: DesktopPetState,
  action: DesktopPetAction,
): DesktopPetState {
  if (action.type === 'interacted') {
    return { stable: state.stable, visual: 'greet' };
  }
  if (action.type === 'motion-finished') {
    return { stable: state.stable, visual: state.stable };
  }
  const stable = stableDesktopPetState(action.phase);
  return {
    stable,
    visual: state.stable === 'working' && stable === 'idle' ? 'celebrate' : stable,
  };
}

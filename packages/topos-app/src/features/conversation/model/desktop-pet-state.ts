import type { UiSession } from '@/features/conversation/model/session.js';

export type DesktopPetStableState = 'idle' | 'working' | 'attention' | 'error' | 'sitting';
export type DesktopPetVisualState = DesktopPetStableState | 'curious' | 'petted' | 'touched';

export interface DesktopPetState {
  readonly stable: DesktopPetStableState;
  readonly visual: DesktopPetVisualState;
  readonly hovering: boolean;
}

export type DesktopPetAction =
  | { readonly type: 'phase-changed'; readonly phase: UiSession['phase'] | undefined }
  | { readonly type: 'hover-started' }
  | { readonly type: 'hover-ended' }
  | { readonly type: 'petted' }
  | { readonly type: 'touched' }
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
  return { stable, visual: stable, hovering: false };
}

export function reduceDesktopPetState(
  state: DesktopPetState,
  action: DesktopPetAction,
): DesktopPetState {
  if (action.type === 'hover-started' || action.type === 'petted') {
    if (state.hovering && state.visual === 'petted') {
      return state;
    }
    return { stable: state.stable, visual: 'petted', hovering: true };
  }
  if (action.type === 'hover-ended') {
    return { stable: state.stable, visual: state.stable, hovering: false };
  }
  if (action.type === 'touched') {
    return { stable: state.stable, visual: 'touched', hovering: state.hovering };
  }
  if (action.type === 'motion-finished') {
    return {
      stable: state.stable,
      visual: state.hovering ? 'curious' : state.stable,
      hovering: state.hovering,
    };
  }
  const nextStable = stableDesktopPetState(action.phase);
  const stable = state.stable === 'working' && nextStable === 'idle' ? 'sitting' : nextStable;
  return {
    stable,
    visual: state.hovering ? 'curious' : stable,
    hovering: state.hovering,
  };
}

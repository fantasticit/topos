import type { UiSession } from '@/features/conversation/model/session.js';

export type DesktopPetStableState =
  'idle' | 'working' | 'attention' | 'error' | 'sitting' | 'sleeping';
export type DesktopPetInteractionState =
  | 'ear-rub'
  | 'head-pat'
  | 'face-poke'
  | 'hand-five'
  | 'tail-chase'
  | 'belly-bounce'
  | 'dash'
  | 'foot-tickle';
export type DesktopPetVisualState = DesktopPetStableState | 'curious' | DesktopPetInteractionState;

export interface DesktopPetState {
  readonly stable: DesktopPetStableState;
  readonly visual: DesktopPetVisualState;
  readonly hovering: boolean;
}

export type DesktopPetAction =
  | { readonly type: 'phase-changed'; readonly phase: UiSession['phase'] | undefined }
  | { readonly type: 'hover-started' }
  | { readonly type: 'hover-ended' }
  | { readonly type: 'settled' }
  | {
      readonly type: 'interacted';
      readonly interaction: DesktopPetInteractionState;
      readonly hovering: boolean;
    }
  | { readonly type: 'motion-finished' };

/** 把角色命中区归一化坐标映射为不同互动，边缘空白也有稳定的最近行为。 */
export function desktopPetInteractionAt(x: number, y: number): DesktopPetInteractionState {
  if (y <= 0.32 && (x <= 0.34 || x >= 0.66)) {
    return 'ear-rub';
  }
  if (x >= 0.22 && x < 0.72 && y <= 0.47) {
    return 'head-pat';
  }
  if (x >= 0.72 && y < 0.78) {
    return 'tail-chase';
  }
  if (y >= 0.72) {
    return 'foot-tickle';
  }
  if (x <= 0.25 && y >= 0.38) {
    return 'hand-five';
  }
  if (y >= 0.58) {
    return 'belly-bounce';
  }
  return 'face-poke';
}

export function isDesktopPetInteractionState(
  visual: DesktopPetVisualState,
): visual is DesktopPetInteractionState {
  return (
    visual === 'ear-rub' ||
    visual === 'head-pat' ||
    visual === 'face-poke' ||
    visual === 'hand-five' ||
    visual === 'tail-chase' ||
    visual === 'belly-bounce' ||
    visual === 'dash' ||
    visual === 'foot-tickle'
  );
}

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
  if (action.type === 'interacted') {
    if (state.hovering === action.hovering && state.visual === action.interaction) {
      return state;
    }
    return { stable: state.stable, visual: action.interaction, hovering: action.hovering };
  }
  if (action.type === 'hover-started') {
    if (state.hovering) {
      return state;
    }
    return {
      stable: state.stable,
      visual: isDesktopPetInteractionState(state.visual) ? state.visual : 'curious',
      hovering: true,
    };
  }
  if (action.type === 'hover-ended') {
    return {
      stable: state.stable,
      visual: isDesktopPetInteractionState(state.visual) ? state.visual : state.stable,
      hovering: false,
    };
  }
  if (action.type === 'motion-finished') {
    return {
      stable: state.stable,
      visual: state.hovering ? 'curious' : state.stable,
      hovering: state.hovering,
    };
  }
  if (action.type === 'settled') {
    if (state.stable !== 'sitting') {
      return state;
    }
    return {
      stable: 'sleeping',
      visual: state.hovering ? 'curious' : 'sleeping',
      hovering: state.hovering,
    };
  }
  const nextStable = stableDesktopPetState(action.phase);
  const stable = state.stable === 'working' && nextStable === 'idle' ? 'sitting' : nextStable;
  let visual: DesktopPetVisualState = stable;
  if (isDesktopPetInteractionState(state.visual)) {
    visual = state.visual;
  } else if (state.hovering) {
    visual = 'curious';
  }
  return {
    stable,
    visual,
    hovering: state.hovering,
  };
}

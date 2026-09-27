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
  | 'foot-tickle'
  | 'run-left'
  | 'run-right';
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

/** 左右点击直接表达移动方向；中心点击保留角色本体互动。 */
export function desktopPetInteractionAt(x: number, y: number): DesktopPetInteractionState {
  void y;
  if (x < 1 / 3) {
    return 'run-left';
  }
  if (x > 2 / 3) {
    return 'run-right';
  }
  return 'face-poke';
}

/** 本体点击沿用 Petdex 的挥手 / 跳跃交替反馈，连续点击也能明确看到两次不同回应。 */
export function nextDesktopPetBodyInteraction(
  previous: DesktopPetInteractionState | null,
): DesktopPetInteractionState {
  return previous === 'hand-five' ? 'belly-bounce' : 'hand-five';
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
    visual === 'foot-tickle' ||
    visual === 'run-left' ||
    visual === 'run-right'
  );
}

/** 方向互动由指针按住周期控制，不进入普通一次性动作队列。 */
export function isDirectionalDesktopPetInteraction(
  visual: DesktopPetVisualState,
): visual is 'run-left' | 'run-right' {
  return visual === 'run-left' || visual === 'run-right';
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

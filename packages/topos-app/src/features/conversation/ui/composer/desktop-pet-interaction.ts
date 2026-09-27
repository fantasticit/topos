import {
  desktopPetInteractionAt,
  isDirectionalDesktopPetInteraction,
  type DesktopPetInteractionState,
  type DesktopPetStableState,
  type DesktopPetVisualState,
} from '@/features/conversation/model/desktop-pet-state.js';

export const STATE_LABEL: Readonly<Record<DesktopPetStableState, string>> = {
  idle: '随时待命',
  working: '正在处理任务',
  attention: '正在等您确认',
  error: '任务遇到问题',
  sitting: '任务完成，坐下来休息',
  sleeping: '任务完成，安心睡着了',
};

export const INTERACTION_LABEL = {
  curious: '正在看着您',
  'ear-rub': '耳朵被轻轻揉了一下',
  'head-pat': '舒服地低下了头',
  'face-poke': '脸颊被轻轻戳了一下',
  'hand-five': '和您击了个掌',
  'tail-chase': '追着尾巴转过身',
  'belly-bounce': '开心地跳了起来',
  dash: '嗖地飞扑过去',
  'foot-tickle': '脚底有点怕痒',
  'run-left': '正在向左跑动',
  'run-right': '正在向右跑动',
} as const satisfies Readonly<Record<'curious' | DesktopPetInteractionState, string>>;

export interface PetTouchPoint {
  readonly x: number;
  readonly y: number;
}

export function touchPointAt(button: HTMLElement, clientX: number, clientY: number): PetTouchPoint {
  const rect = button.getBoundingClientRect();
  const x = rect.width > 0 ? Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) : 0.5;
  const y = rect.height > 0 ? Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)) : 0.55;
  return { x, y };
}

export function applyTouchPoint(button: HTMLElement, touch: PetTouchPoint): void {
  button.style.setProperty('--pet-touch-x', `${Math.round(touch.x * 100)}%`);
  button.style.setProperty('--pet-touch-y', `${Math.round(touch.y * 100)}%`);
}

export function interactionAt(button: HTMLElement, clientX: number, clientY: number) {
  const touch = touchPointAt(button, clientX, clientY);
  return { interaction: desktopPetInteractionAt(touch.x, touch.y), touch };
}

export function directionalInteractionActive(
  dragging: boolean,
  visual: DesktopPetVisualState,
): boolean {
  return dragging && isDirectionalDesktopPetInteraction(visual);
}

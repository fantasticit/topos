import type { KeyboardEvent } from 'react';

/** 方向键与首尾键选择预览卡；Enter、空格仍由原生按钮处理。 */
export function navigateAppearanceChoice(event: KeyboardEvent<HTMLElement>, selector: string) {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  if (!keys.includes(event.key)) {
    return;
  }
  const buttons = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(`${selector}:not(:disabled)`),
  ];
  if (buttons.length === 0) {
    return;
  }
  const current = buttons.indexOf((event.target as Element).closest('button')!);
  if (current < 0) {
    return;
  }
  let next: number;
  if (event.key === 'Home') {
    next = 0;
  } else if (event.key === 'End') {
    next = buttons.length - 1;
  } else {
    const previous = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    next = (current + (previous ? -1 : 1) + buttons.length) % buttons.length;
  }
  event.preventDefault();
  buttons[next]!.focus();
  buttons[next]!.click();
}

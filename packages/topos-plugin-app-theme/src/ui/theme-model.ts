import type { UiTheme } from '@topos/ui-extension';
export interface Appearance {
  readonly font: string;
  readonly typeSize: number;
}
export type ThemeAction =
  | { readonly type: 'scheme'; readonly scheme: 'light' | 'dark' }
  | { readonly type: 'skin'; readonly skin: UiTheme }
  | { readonly type: 'forget-skin'; readonly id: string }
  | { readonly type: 'appearance'; readonly appearance: Partial<Appearance> };
export const TYPE_SIZE_STEPS = [12, 14, 15, 16, 17, 18, 20, 22] as const;
export function snapTypeSize(value: number): number {
  const clamped = Number.isNaN(value) ? 14 : Math.min(32, Math.max(10, Math.round(value)));
  return TYPE_SIZE_STEPS.reduce((best, step) =>
    Math.abs(step - clamped) < Math.abs(best - clamped) ? step : best,
  );
}

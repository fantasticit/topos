export interface AlphaBox {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export const CANVAS: Readonly<{
  width: number;
  height: number;
  feetY: number;
  centerX: number;
}>;
export const JOINT_LIMIT: number;
export const JOINT_FAIL: number;
export const FEET_TOLERANCE: number;
export const CENTER_TOLERANCE: number;
export const SAFE_MARGIN: number;
export const STANDING_HEIGHT: number;
export const ALPHA_THRESHOLD: number;
export const INTERIOR_TRANSLUCENCY_LIMIT: number;

export function interiorTranslucency(
  rgba: Uint8Array,
  width: number,
  height: number,
): number;
export function alphaBox(
  rgba: Uint8Array,
  width: number,
  height: number,
  threshold?: number,
): AlphaBox | null;
export function hasRealAlpha(rgba: Uint8Array): boolean;
export function frameDifference(a: Uint8Array, b: Uint8Array): number;
export function normalization(
  reference: AlphaBox,
  clipFirst: AlphaBox,
  standingHeight?: number,
): { readonly scale: number; readonly x: number; readonly y: number };
export function anchorProblems(box: AlphaBox | null, expected?: AlphaBox | null): string[];
export function safetyOverflow(box: AlphaBox | null): { readonly top: number; readonly side: number };
export function mirrorFrame(rgba: Uint8Array, width: number, height: number): Uint8Array;

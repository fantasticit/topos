export const DESKTOP_PET_SCALE_MIN = 0.7;
export const DESKTOP_PET_SCALE_MAX = 4;
export const DESKTOP_PET_CELL_WIDTH = 192;
export const STANDALONE_PET_BASE_SIZE = DESKTOP_PET_CELL_WIDTH;

export function isDesktopPetScale(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= DESKTOP_PET_SCALE_MIN &&
    value <= DESKTOP_PET_SCALE_MAX
  );
}

export function clampDesktopPetScale(value: number): number {
  return Number.isFinite(value)
    ? Math.max(DESKTOP_PET_SCALE_MIN, Math.min(DESKTOP_PET_SCALE_MAX, value))
    : 1;
}

export function standalonePetContentSize(scale: number): number {
  return STANDALONE_PET_BASE_SIZE * clampDesktopPetScale(scale);
}

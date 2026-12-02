export const PIN_TOLERANCE_PX = 32;

export function isPinnedToBottom(
  box: {
    readonly scrollTop: number;
    readonly clientHeight: number;
    readonly scrollHeight: number;
  },
  tolerance = PIN_TOLERANCE_PX,
): boolean {
  return box.scrollHeight - box.clientHeight - box.scrollTop <= tolerance;
}

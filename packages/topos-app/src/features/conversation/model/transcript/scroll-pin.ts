export const PIN_SLACK_PX = 32;

export function isPinnedToBottom(
  box: {
    readonly scrollTop: number;
    readonly clientHeight: number;
    readonly scrollHeight: number;
  },
  slack = PIN_SLACK_PX,
): boolean {
  return box.scrollHeight - box.clientHeight - box.scrollTop <= slack;
}

export function thinkingChoiceKey(
  workspaceId: string,
  sessionId: string | null,
  modelId: string,
): string {
  return `topos.thinking.${JSON.stringify([workspaceId, sessionId, modelId])}`;
}

export function readThinkingChoice(
  workspaceId: string,
  sessionId: string | null,
  modelId: string,
): string | undefined {
  try {
    return sessionStorage.getItem(thinkingChoiceKey(workspaceId, sessionId, modelId)) ?? undefined;
  } catch {
    return undefined;
  }
}

export function saveThinkingChoice(
  workspaceId: string,
  sessionId: string | null,
  modelId: string,
  value: string | undefined,
): void {
  try {
    const key = thinkingChoiceKey(workspaceId, sessionId, modelId);
    if (value === undefined) {
      sessionStorage.removeItem(key);
    } else {
      sessionStorage.setItem(key, value);
    }
  } catch {
    /* 浏览器禁止存储时仍允许发送当前选择。 */
  }
}

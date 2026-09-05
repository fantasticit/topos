import { useReducer } from 'react';
import { readThinkingChoice, saveThinkingChoice, thinkingChoiceKey } from '@/platform/browser/session-thinking.js';

export function useSessionThinking(workspaceId: string, sessionId: string | null, modelId: string) {
  const [local, setLocal] = useReducer(
    (
      state: Record<string, string | undefined>,
      action: { key: string; value: string | undefined },
    ) => ({ ...state, [action.key]: action.value }),
    {},
  );
  const key = thinkingChoiceKey(workspaceId, sessionId, modelId);
  return {
    value: Object.hasOwn(local, key)
      ? local[key]
      : readThinkingChoice(workspaceId, sessionId, modelId),
    onChange: (value: string | undefined) => {
      saveThinkingChoice(workspaceId, sessionId, modelId, value);
      setLocal({ key, value });
    },
  };
}

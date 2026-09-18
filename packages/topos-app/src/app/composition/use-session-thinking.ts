import { useMemo, useReducer } from 'react';
import {
  readThinkingChoice,
  saveThinkingChoice,
  thinkingChoiceKey,
} from '@/platform/browser/session-thinking.js';

export function useSessionThinking(workspaceId: string, sessionId: string | null, modelId: string) {
  const [local, setLocal] = useReducer(
    (
      state: Record<string, string | undefined>,
      action: { key: string; value: string | undefined },
    ) => ({ ...state, [action.key]: action.value }),
    {},
  );
  const key = thinkingChoiceKey(workspaceId, sessionId, modelId);
  // 存储按键读一次：这一格挂在输入区上，而输入区随根组件每帧重渲。
  const stored = useMemo(
    () => readThinkingChoice(workspaceId, sessionId, modelId),
    [workspaceId, sessionId, modelId],
  );
  return {
    value: Object.hasOwn(local, key) ? local[key] : stored,
    onChange: (value: string | undefined) => {
      saveThinkingChoice(workspaceId, sessionId, modelId, value);
      setLocal({ key, value });
    },
  };
}

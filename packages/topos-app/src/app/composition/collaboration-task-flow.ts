import type { SummonRef } from '@topos/core/protocol';

import type { AppAction, AppState } from '@/app/composition/app-state.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { codeOf, messageOf } from '@/shared/lib/report-error.js';
import { buildPayload, modelChoice } from '@/shared/lib/slash.js';

import { createLiveSession, sendLive } from './app-flows.js';

type CollaborationTaskInput = {
  readonly bridge: HostBridge | undefined;
  readonly state: AppState;
  readonly currentModelId: string | null;
  readonly workspaces: readonly { id: string; name: string }[];
  readonly dispatch: (action: AppAction) => void;
  readonly dispatchLive: (action: LiveAction) => void;
  readonly onSummonInSession: ((ref: SummonRef, sessionId: string) => Promise<void>) | undefined;
};

/** 项目群聊的一次提交：创建任务、召集小队，再发送首条消息。 */
export async function submitCollaborationInNewTask(
  input: CollaborationTaskInput & {
    readonly ref: SummonRef;
    readonly prompt: string;
    readonly onSummonInSession: (ref: SummonRef, sessionId: string) => Promise<void>;
  },
): Promise<void> {
  const sessionId = await createLiveSession(
    input.bridge,
    input.state.workspaceId,
    input.workspaces,
    input.dispatch,
    input.dispatchLive,
  );
  if (sessionId === null) {
    return;
  }

  try {
    await input.onSummonInSession(input.ref, sessionId);
  } catch (error) {
    input.dispatchLive({
      type: 'error',
      message: messageOf(error),
      code: codeOf(error),
      sessionId,
    });
    input.dispatch({ type: 'compose-prompt', text: input.prompt, keepRoute: true });
    return;
  }

  await sendLive(
    input.bridge,
    { ...input.state, currentSessionId: sessionId },
    input.workspaces,
    buildPayload({
      workspaceId: input.state.workspaceId,
      sandboxMode: input.state.sandboxMode,
      text: input.prompt,
      ...modelChoice(input.currentModelId),
    }),
    input.dispatch,
    input.dispatchLive,
  );
}

export function collaborationTaskHandlerOf(
  input: CollaborationTaskInput,
): ((ref: SummonRef, prompt: string) => void) | undefined {
  const onSummonInSession = input.onSummonInSession;
  if (onSummonInSession === undefined) {
    return undefined;
  }

  return (ref, prompt) => {
    void submitCollaborationInNewTask({ ...input, ref, prompt, onSummonInSession });
  };
}

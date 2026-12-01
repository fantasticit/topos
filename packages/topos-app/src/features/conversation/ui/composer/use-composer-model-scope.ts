/**
 * 输入坞的模型选择作用域（P1-c）：把会话的模型优先绑定并进任务选择，算出「这一句交给哪个引擎」
 * 与「这条会话是不是由引擎整会话持有」，并给输入框一个「这一下选择要不要另开会话」的口子。
 * 判据全在 `composer-engine.ts`，这里只做接线。
 */
import { useMemo } from 'react';
import type { useTaskModelChoice } from '@/features/models/application/index.js';
import { useSessionEngineModels } from '@/features/models/application/use-session-engine-models.js';
import type { UiSession } from '@/features/conversation/model/session.js';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';
import {
  composerEngineOf,
  effectiveModelSelection,
  selectionStartsNewSession,
} from './composer-engine.js';

/** 另开一条会话并选中 `selection`，把 `draft` 带进新会话的输入框；没开成回 `false`。 */
export type StartWithModel = (selection: ModelSelection, draft: string) => Promise<boolean>;

export interface ComposerModelSwitch {
  startsNewSession(next: ModelSelection): boolean;
  start: StartWithModel;
}

export function useComposerModelScope(input: {
  readonly taskModel: ReturnType<typeof useTaskModelChoice>;
  readonly current: UiSession | undefined;
  readonly holderId: string | undefined;
  readonly inputHistory: readonly string[] | undefined;
  readonly onStartWithModel: StartWithModel | undefined;
}) {
  const { taskModel, current, holderId, onStartWithModel } = input;
  const binding =
    current?.sessionId === taskModel.sessionId ? current?.presentation?.engineBinding : undefined;
  const selection = effectiveModelSelection(taskModel.selection, binding);
  const rows = useSessionEngineModels(taskModel.bridge, taskModel.workspaceId).models;
  const fact = composerEngineOf(selection, rows, binding);
  // 按内容定身份：引擎事实每次渲染都重算，输入区地址不该因此每帧换新。
  const factKey = fact === undefined ? '' : JSON.stringify(fact);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 以内容键代替对象身份
  const engine = useMemo(() => fact, [factKey]);
  const engineHeld = binding !== undefined && binding.owner === holderId;
  const hasConversation =
    (input.inputHistory?.length ?? 0) > 0 ||
    current?.title !== undefined ||
    current?.preview !== undefined;
  const scope = useMemo(() => ({ ...taskModel, selection }), [taskModel, selection]);
  const modelSwitch = useMemo<ComposerModelSwitch | undefined>(
    () =>
      onStartWithModel === undefined
        ? undefined
        : {
            startsNewSession: (next) =>
              selectionStartsNewSession(next, {
                sessionId: taskModel.sessionId,
                hasConversation,
                binding,
                holder: holderId,
              }),
            start: onStartWithModel,
          },
    [onStartWithModel, taskModel.sessionId, hasConversation, binding, holderId],
  );
  return { scope, selection, engine, engineHeld, modelSwitch };
}

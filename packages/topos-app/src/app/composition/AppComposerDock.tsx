import type { ComponentProps } from 'react';
import {
  failedInputOf,
  composerActivityOf,
  type GuiRow,
} from '@/features/conversation/model/index.js';
import { useInputHistory } from './use-root-derivations.js';
import { ComposerDock } from '@/features/conversation/index.js';
import { useSessionThinking } from './use-session-thinking.js';

/** 应用装配会话选择的浏览器持久化；输入区只接收选择状态与变更回调。 */
export function AppComposerDock({
  transcriptRows,
  runs,
  ...props
}: Omit<
  ComponentProps<typeof ComposerDock>,
  'thinking' | 'inputHistory' | 'retryPrompt' | 'activity'
> & {
  readonly runs: Parameters<typeof composerActivityOf>[1];
  readonly transcriptRows: readonly GuiRow[];
}) {
  const inputHistory = useInputHistory(transcriptRows);
  const thinking = useSessionThinking(
    props.state.workspaceId,
    props.state.currentSessionId,
    props.currentModelId ?? '',
  );
  return (
    <ComposerDock
      {...props}
      activity={composerActivityOf(props.current, runs, transcriptRows)}
      inputHistory={inputHistory}
      recoveryRows={transcriptRows}
      retryPrompt={failedInputOf(
        transcriptRows,
        props.current?.failedUserFrameId,
        props.current?.failedInputText,
      )}
      thinking={thinking}
    />
  );
}

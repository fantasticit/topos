import type { ComponentProps } from 'react';
import { settledFailedInputOf } from '@/features/conversation/model/composer/input-history.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { useInputHistory } from './use-root-derivations.js';
import { ComposerDock } from '@/features/conversation/index.js';
import { useSessionThinking } from './use-session-thinking.js';

/** 应用装配会话选择的浏览器持久化；输入区只接收选择状态与变更回调。 */
export function AppComposerDock({
  transcriptRows,
  ...props
}: Omit<ComponentProps<typeof ComposerDock>, 'thinking' | 'inputHistory' | 'retryPrompt'> & {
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
      inputHistory={inputHistory}
      retryPrompt={settledFailedInputOf(transcriptRows)}
      thinking={thinking}
    />
  );
}

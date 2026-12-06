import { useSyncExternalStore, type ComponentProps } from 'react';
import {
  failedInputOf,
  composerActivityOf,
  type GuiRow,
} from '@/features/conversation/model/index.js';
import { hostConnection } from '@/platform/host/host-connection.js';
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
  'thinking' | 'inputHistory' | 'retryPrompt' | 'activity' | 'sendOffline'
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
  // 只在「连上过又断了」时停用发送（U21）；从没连上过的那段沿用原有处理。
  const connection = useSyncExternalStore(hostConnection.subscribe, hostConnection.get);
  const offline = connection.everConnected && connection.phase !== 'connected';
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
      sendOffline={offline}
    />
  );
}

import type { ComponentProps } from 'react';
import { ExternalComposer, type ExternalBinding } from '@/features/external-agent/index.js';
import { ComposerDock } from '@/features/conversation/index.js';
import { useSessionThinking } from './use-session-thinking.js';

/** 应用装配会话选择的浏览器持久化；输入区只接收选择状态与变更回调。 */
export function AppComposerDock(
  props: Omit<ComponentProps<typeof ComposerDock>, 'thinking'> & {
    externalBinding?: ExternalBinding | null;
  },
) {
  const thinking = useSessionThinking(
    props.state.workspaceId,
    props.state.currentSessionId,
    props.currentModelId ?? '',
  );
  if (props.externalBinding) {
    return <ExternalComposer {...props} binding={props.externalBinding} />;
  }
  return <ComposerDock {...props} thinking={thinking} />;
}

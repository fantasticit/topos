/** 设置弹窗里的「Agent 对话」一格（settings 槽 pane 放置）：上下文发送、自动摘要与会话续接。 */
import { useEffect, useMemo } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createExternalAgentPort } from '../data/port.js';
import { reportHeight } from '../shared/platform.js';
import { AgentConversationSettings } from '../ui/AgentConversationSettings.js';

export function ConversationSettingsPane(props: {
  readonly client: PluginSurfaceClient;
  readonly root: HTMLElement;
}) {
  const port = useMemo(() => createExternalAgentPort(props.client), [props.client]);
  useEffect(() => reportHeight(props.client, props.root), [props.client, props.root]);
  return <AgentConversationSettings port={port} />;
}

import { createRoot } from 'react-dom/client';
import { surfaceRootOptions, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { GoalPanel } from './goal-panel.js';
/** 任务身份只取公开 surface 上下文；控制请求由宿主按 owner 校验。 */
export async function mountPluginSurface(element: HTMLElement, client: PluginSurfaceClient) {
  const [workspace, conversation, appearance] = (await Promise.all([
    client.call('workspace.current'),
    client.call('conversation.current'),
    client.call('appearance.tokens'),
  ])) as [
    { workspace: { id: string } },
    { sessionId: string },
    { appearance?: { scheme?: string } },
  ];
  if (!workspace.workspace?.id || !conversation?.sessionId) {
    throw new Error('请先打开一个任务后设置持续目标。');
  }
  const root = createRoot(element, surfaceRootOptions());
  root.render(
    <GoalPanel
      client={client}
      refValue={{ workspaceId: workspace.workspace.id, sessionId: conversation.sessionId }}
      scheme={appearance.appearance?.scheme === 'dark' ? 'dark' : 'light'}
    />,
  );
  await client.report({ height: 440 });
  return () => root.unmount();
}

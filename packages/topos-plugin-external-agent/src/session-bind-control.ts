import { requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginDataScopeHandle } from '@topos/plugin-node-api';

import { bindEngineSession, type ExternalBindPorts } from './node/session-bind.js';

/** 把一条空白会话固定交给某个本机运行时（固定引擎会话）；取代宿主旧的 `session.create.engine`。 */
export const EXTERNAL_SESSION_BIND_METHOD = 'external-agent.session.bind';

export function createExternalSessionBindControl(
  portsFor: (scope: PluginDataScopeHandle) => ExternalBindPorts | undefined,
) {
  return controlContribution(
    [EXTERNAL_SESSION_BIND_METHOD],
    async (context, _method, params) => {
      if (context.userScope === undefined) {
        throw new Error('Agent 运行时的会话绑定缺少用户作用域，请重新打开工作区后再试。');
      }
      const ports = portsFor(context.userScope);
      if (ports === undefined) {
        throw new Error('Agent 运行时插件当前不可用，请在「插件」页确认它已启用后再试。');
      }
      const sessionId = requiredString(params, 'sessionId');
      const workspaceId =
        params.workspaceId === undefined
          ? (context.agent?.session(sessionId)?.workspaceId ?? context.workspaceId)
          : requiredString(params, 'workspaceId');
      if (workspaceId === undefined) {
        throw new Error('请先选择工作区。');
      }
      await bindEngineSession(ports, {
        workspaceId,
        sessionId,
        agent: requiredString(params, 'agent'),
        project: requiredString(params, 'project'),
      });
      context.userScope.assertActive();
      return { sessionId, workspaceId };
    },
    { dataScope: 'user' },
  );
}

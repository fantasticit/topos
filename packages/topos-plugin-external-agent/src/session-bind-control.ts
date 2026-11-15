import { requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginDataScopeHandle } from '@topos/plugin-node-api';

import {
  bindEngineSession,
  type ExternalBindPorts,
  type ExternalBindRequest,
} from './node/session-bind.js';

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
      const startCommit = peerStartCommit(params.startCommit, context.peerCaller !== undefined);
      const allowNetwork = params.allowNetwork;
      if (allowNetwork !== undefined && (allowNetwork !== true || startCommit === undefined)) {
        throw new Error('仅固定基线的修复任务可以请求网络访问。');
      }
      const workspaceId =
        params.workspaceId === undefined
          ? ((typeof params.sessionId === 'string'
              ? context.agent?.session(params.sessionId)?.workspaceId
              : undefined) ?? context.workspaceId)
          : requiredString(params, 'workspaceId');
      if (workspaceId === undefined) {
        throw new Error('请先选择工作区。');
      }
      const request = {
        workspaceId,
        agent: requiredString(params, 'agent'),
        project: requiredString(params, 'project'),
        ...(startCommit === undefined ? {} : { startCommit }),
        ...(allowNetwork === true ? { allowNetwork } : {}),
      };
      const sessionId =
        params.sessionId === undefined
          ? await createBoundSession(ports, request)
          : requiredString(params, 'sessionId');
      if (params.sessionId !== undefined) {
        await bindEngineSession(ports, { ...request, sessionId });
      }
      context.userScope.assertActive();
      return { sessionId, workspaceId };
    },
    { dataScope: 'user' },
  );
}

function peerStartCommit(value: unknown, peer: boolean): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!peer || typeof value !== 'string' || !/^[a-f0-9]{40}$/u.test(value)) {
    throw new Error('不能绑定此修复基线。');
  }
  return value;
}

async function createBoundSession(
  ports: ExternalBindPorts,
  request: Omit<ExternalBindRequest, 'sessionId'>,
): Promise<string> {
  if (request.startCommit === undefined || ports.createSession === undefined) {
    throw new Error('当前调用无法新建固定基线的会话。');
  }
  return ports.createSession(request.workspaceId, {
    prepare: (sessionId) => bindEngineSession(ports, { ...request, sessionId }),
  });
}

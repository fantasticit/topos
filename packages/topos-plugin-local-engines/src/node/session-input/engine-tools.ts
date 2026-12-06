/**
 * **引擎会话执行方的工具端口（会话工具访问）。**
 *
 * 只发给本插件认领的模型优先会话，判据与权限申请端口相同（`engine-permission.ts`）：召唤、同伴与
 * 成员任务没有会话认领，不带端口，本机程序也就不挂任何工具服务。沙箱档取任务档位、请求方取引擎表，
 * 都不由执行方自报；无人值守取这一句认领时记下的那一格。
 *
 * 端口每一轮重新向平台取（按轮认领的约定）。执行方只报原生调用标识，这里按轮次补成工具行标识
 * （`tool-activity.ts` 的 `toolRowId`），平台的审批卡据此对上界面上的那一行。
 */
import type { PluginSessionRef } from '@topos/plugin-node-api';

import { engineOfProvider, isEngineProfile } from '../../engine/engines.js';
import type { ProviderToolsPort } from '../../ports.js';
import { errorText } from '../../providers/shared.js';
import { mcpToolResult } from '../../providers/tool-bridge.js';
import type { ExternalTask } from '../../task-types.js';
import { toolRowId } from '../../tool-activity.js';
import type { ExternalSessionInputContext } from './context.js';
import { sandboxModeOf } from './engine-permission.js';

/** `turn` 是这一轮的指令标识，即工具帧的轮次前缀。 */
export function engineToolsPort(
  host: ExternalSessionInputContext,
  task: ExternalTask,
  turn: string,
): ProviderToolsPort | undefined {
  const engine = engineOfProvider(task.profile.provider);
  if (!isEngineProfile(task.profile) || engine === undefined) {
    return undefined;
  }
  const session: PluginSessionRef = { sessionId: task.sessionId, workspaceId: task.workspaceId };
  const access = host.tools(session, {
    sandboxMode: sandboxModeOf(task.access),
    requester: { name: engine.title, product: engine.brandIcon },
    unattended: host.unattended(session.sessionId),
    // 两款本机程序都把 MCP 工具结果里的图像内容交给自己的模型：截图一类结果按图交出。
    imageInput: true,
  });
  if (access === undefined) {
    return undefined;
  }
  return Object.freeze({
    descriptors: () => access.list(),
    async invoke(name, input, { callId, signal }) {
      try {
        return mcpToolResult(
          await access.call(name, input, { callId: toolRowId(turn, callId), signal }),
        );
      } catch (error) {
        // 平台装配失败：仍以工具结果交还，传输层不必各自再接一次异常。
        return { content: [{ type: 'text', text: errorText(error) }], isError: true };
      }
    },
  } satisfies ProviderToolsPort);
}

/**
 * 从平台给接管卡界面的「当前输入请求」里取出本插件的 payload。请求由本插件的工具发出
 * （`tool/handoff.ts`），形状见 `handoff-methods.ts`；不是本插件的接管卡、或字段不全时取不出。
 */
import { HANDOFF_SURFACE_ID, PLUGIN_ID, type HandoffPayload } from '../../handoff-methods.js';

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

/** `current` 是 `input-request.current` 的答复：`{ pendingId, request }`。 */
export function handoffPayloadOf(current: unknown): HandoffPayload | null {
  const request = recordOf(recordOf(current)?.request);
  const configuration = recordOf(request?.configuration);
  const payload = recordOf(configuration?.payload);
  if (
    request?.type !== 'input' ||
    configuration?.pluginId !== PLUGIN_ID ||
    configuration.surfaceId !== HANDOFF_SURFACE_ID ||
    payload === null
  ) {
    return null;
  }
  const { sessionId, tabId, site, reason } = payload;
  return typeof sessionId === 'string' &&
    typeof tabId === 'string' &&
    typeof site === 'string' &&
    typeof reason === 'string'
    ? { sessionId, tabId, site, reason }
    : null;
}

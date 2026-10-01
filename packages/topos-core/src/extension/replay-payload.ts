/** 扩展事件进入观察重放面之前的显式最小化注册表。 */
import { createDisposer, type Disposer } from '../registry/disposer.js';
import type { ExtensionEvent } from '../session/types.js';
import type { ExtensionReplayPayloadProjector } from '../observability/replay.js';
import { FAILURE_GUIDANCE_EVENT } from '../session/failure-guidance.js';
import { LANGUAGE_REMINDER_EVENT } from '../session/language-reminder.js';

/** 两种内置提醒的正文已经进入模型请求；观察面只带出同一段正文，不携带运行标识与预算。 */
const modelMessageText: ExtensionReplayPayloadProjector = (event) => {
  const text = event.payload['text'];
  return typeof text === 'string' ? { text } : undefined;
};

const projectors = new Map<string, ExtensionReplayPayloadProjector>([
  [LANGUAGE_REMINDER_EVENT, modelMessageText],
  [FAILURE_GUIDANCE_EVENT, modelMessageText],
]);

/**
 * 扩展自己声明一份可展示、已最小化的重放载荷。未登记的扩展只暴露 `extType`，
 * 私有事件正文绝不因观察层的逃生舱而默认越过边界。
 */
export function registerExtensionReplayPayload(
  extType: string,
  projector: ExtensionReplayPayloadProjector,
): Disposer {
  if (projectors.has(extType)) {
    throw new Error(`扩展重放载荷 ${extType} 已登记，不能静默覆盖。`);
  }
  projectors.set(extType, projector);
  return createDisposer(() => {
    if (projectors.get(extType) === projector) {
      projectors.delete(extType);
    }
  });
}

/** 组合根把这一份解析器显式递给观察折叠器；观察层本身不持有全局注册状态。 */
export function extensionReplayPayloadOf(
  event: ExtensionEvent,
): Readonly<Record<string, unknown>> | undefined {
  return projectors.get(event.extType)?.(event);
}

export type { ExtensionReplayPayloadProjector } from '../observability/replay.js';

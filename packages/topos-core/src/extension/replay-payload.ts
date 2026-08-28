/** 扩展事件进入观察重放面之前的显式最小化注册表。 */
import { createDisposer, type Disposer } from '../registry/disposer.js';
import type { ExtensionEvent } from '../session/types.js';
import type { ExtensionReplayPayloadProjector } from '../observability/replay.js';

const projectors = new Map<string, ExtensionReplayPayloadProjector>();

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

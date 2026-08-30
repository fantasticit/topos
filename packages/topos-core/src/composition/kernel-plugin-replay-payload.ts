import {
  registerExtensionReplayPayload,
  type ExtensionReplayPayloadProjector,
} from '../extension/replay-payload.js';
import type { Disposer } from '../registry/disposer.js';
import { retainBuiltinEffect } from './kernel-plugin-builtin-effects.js';

/** 可信静态入口可共享同owner同实现；普通动态注册仍由原注册表拒绝所有重名。 */
export function retainBuiltinReplayPayload(
  owner: string,
  eventType: string,
  projector: ExtensionReplayPayloadProjector,
): Disposer {
  return retainBuiltinEffect(owner, `replay:${eventType}`, [projector], () =>
    registerExtensionReplayPayload(eventType, projector),
  );
}

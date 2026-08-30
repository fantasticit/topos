import { decodeServerFrame, parseServerFrame } from '@topos/core/protocol';
import type { UiSessionEvents } from '@topos/ui-extension';
import type { HostBridge } from './host-bridge.js';

function freezeDeep<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      freezeDeep(child);
    }
    Object.freeze(value);
  }
  return value;
}

/** 只读订阅已有会话事件，不改变 attach 范围，也不暴露传输对象。 */
export function createUiSessionEvents(
  bridge: HostBridge | undefined,
  onError?: (error: unknown) => void,
): UiSessionEvents {
  return {
    subscribe(sessionId, listener) {
      if (bridge === undefined) {
        return () => undefined;
      }
      return bridge.subscribe((envelope) => {
        if (envelope.type !== 'frame' || envelope.sessionId !== sessionId) {
          return;
        }
        const result =
          typeof envelope.frame === 'string'
            ? decodeServerFrame(envelope.frame)
            : parseServerFrame(envelope.frame);
        if (!result.ok || result.frame.kind !== 'event') {
          return;
        }
        const frame = result.frame;
        try {
          listener(
            freezeDeep(
              structuredClone({
                event: frame.event as unknown as Readonly<Record<string, unknown>>,
                seq: frame.seq,
                runId: frame.runId,
                replay: envelope.replay === true,
              }),
            ),
          );
        } catch (error) {
          try {
            onError?.(error);
          } catch {
            /* 故障报告不阻断共享事件总线。 */
          }
        }
      });
    },
  };
}

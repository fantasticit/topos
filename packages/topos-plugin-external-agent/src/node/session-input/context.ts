/**
 * 本插件认领会话输入时共用的那几样：平台签发的会话控制与呈现端口、自己的运行时门面，
 * 以及「这条会话此刻有没有本插件停着的提问」这份账。
 *
 * 提问计数归本插件自己记：平台的请求表里还可能有别人的提问，本插件只关心自己的那些
 * 是否还挂着（挂着时不能把相位改回运行中，否则授权卡会被状态覆盖）。
 */
import type { DocStore, InputRequest } from '@topos/core';
import type {
  PluginSessionAnswer,
  PluginSessionControl,
  PluginSessionPresenter,
  PluginSessionRef,
} from '@topos/plugin-node-api';

import type { ExternalFileLibrary } from '../../file-library.js';
import type { ExternalHostFacade } from '../host-runtime.js';

export interface ExternalSessionInputPorts {
  readonly onSessionSourceChanged?: (() => void) | undefined;
  readonly userId: string;
  readonly docs: DocStore;
  readonly control: PluginSessionControl;
  readonly presenter?: PluginSessionPresenter | undefined;
  readonly files: ExternalFileLibrary | undefined;
  /** 运行时门面晚于本模块创建（两者互相引用），按需取。 */
  readonly runtime: () => ExternalHostFacade;
}

export interface ExternalSessionInputContext extends ExternalSessionInputPorts {
  /** 经平台提问；插件收场（quiesce）时本地以 cancelled 兑现，不让执行链挂住。 */
  ask(session: PluginSessionRef, request: InputRequest): Promise<PluginSessionAnswer>;
  /** 本插件在这条会话上还有没有停着的提问。 */
  asking(sessionId: string): boolean;
  /** 本插件已持有，或此刻能接管这条会话。 */
  hold(session: PluginSessionRef): boolean;
  /** 只在本插件仍持有时执行；平台已收回（插件排空、会话移除）就什么都不做。 */
  whileOwned(session: PluginSessionRef, action: () => void): void;
  readonly closing: AbortSignal;
  close(): void;
}

const CANCELLED: PluginSessionAnswer = Object.freeze({ outcome: 'cancelled' });

/** 端口在本代排空后一律拒绝；那时本插件已不持有任何会话。 */
function ownsSafely(control: PluginSessionControl, session: PluginSessionRef): boolean {
  try {
    return control.owns(session);
  } catch {
    return false;
  }
}

export function createExternalSessionInputContext(
  ports: ExternalSessionInputPorts,
): ExternalSessionInputContext {
  const pending = new Map<string, number>();
  const closing = new AbortController();
  const adjust = (sessionId: string, delta: number) => {
    const next = (pending.get(sessionId) ?? 0) + delta;
    if (next <= 0) {
      pending.delete(sessionId);
    } else {
      pending.set(sessionId, next);
    }
  };
  return {
    ...ports,
    closing: closing.signal,
    async ask(session, request) {
      if (closing.signal.aborted) {
        return CANCELLED;
      }
      adjust(session.sessionId, 1);
      try {
        const asked = ports.control.ask(session, request);
        const closed = new Promise<PluginSessionAnswer>((resolve) =>
          closing.signal.addEventListener('abort', () => resolve(CANCELLED), { once: true }),
        );
        return await Promise.race([asked, closed]);
      } finally {
        adjust(session.sessionId, -1);
      }
    },
    asking: (sessionId) => (pending.get(sessionId) ?? 0) > 0,
    hold(session) {
      if (ownsSafely(ports.control, session)) {
        return true;
      }
      try {
        ports.control.adopt(session);
        return true;
      } catch {
        // 别的插件占着、平台在跑或会话不在这台宿主上：这一回不接管。
        return false;
      }
    },
    whileOwned(session, action) {
      if (ownsSafely(ports.control, session)) {
        action();
      }
    },
    close: () => closing.abort(),
  };
}

/**
 * 本插件认领会话输入时共用的那几样：平台签发的会话控制与呈现端口、自己的运行时门面，
 * 以及「这条会话此刻有没有本插件停着的提问」这份账。
 *
 * 提问计数归本插件自己记：平台的请求表里还可能有别人的提问，本插件只关心自己的那些
 * 是否还挂着（挂着时不能把相位改回运行中，否则授权卡会被状态覆盖）。
 */
import type { DocStore, InputRequest } from '@topos/core';
import type {
  PluginPermissionAnswer,
  PluginPermissionRequest,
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
  /**
   * 经平台申请一次越界权限；插件收场（quiesce）时撤回还在等的申请，收场之后直接抛错、不出卡。
   * 停着期间计入 {@link asking}；答复后本插件仍持有且再无停着的提问时，相位回到运行中。
   */
  askPermission(
    session: PluginSessionRef,
    request: PluginPermissionRequest,
    signal: AbortSignal,
  ): Promise<PluginPermissionAnswer>;
  /** 本插件此刻是否持有这条会话（端口已失效时为否）。 */
  owns(session: PluginSessionRef): boolean;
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

const PLUGIN_CLOSING = '本插件正在收场，不再申请权限。';

/** 审批卡收起后相位回到运行中（平台不自动切回）；会话已不归本插件就不动。 */
function resumeRunning(control: PluginSessionControl, session: PluginSessionRef): void {
  if (ownsSafely(control, session)) {
    try {
      control.setPhase(session, 'running');
    } catch {
      // 归属刚好在这两步之间被收回：相位由收回方负责。
    }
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
    async askPermission(session, request, signal) {
      if (closing.signal.aborted) {
        throw new Error(PLUGIN_CLOSING);
      }
      adjust(session.sessionId, 1);
      try {
        return await ports.control.askPermission(session, request, {
          signal: AbortSignal.any([signal, closing.signal]),
        });
      } finally {
        adjust(session.sessionId, -1);
        if (!pending.has(session.sessionId) && !closing.signal.aborted) {
          resumeRunning(ports.control, session);
        }
      }
    },
    owns: (session) => ownsSafely(ports.control, session),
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

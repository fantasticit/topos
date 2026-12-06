import { useEffect, useMemo, useState } from 'react';

import type { UiSession } from '@/features/conversation/model/index.js';
import {
  openTaskInNewWindow,
  subscribeTaskWindows,
  taskWindowsAvailable,
} from '@/platform/desktop/task-window.js';
import type { LiveAction } from './live-state.js';

const NONE: ReadonlySet<string> = new Set();

/**
 * 主窗口这一侧的任务窗口（U20）：哪几条任务此刻开着窗口，以及「在新窗口打开」这个动作。
 *
 * 只有主窗口、且在桌面壳里时才有；否则名单为空、动作缺席（菜单项与快捷键随之不出现）。
 * 打开失败时原生壳回的是一句可直接给用户看的话，原样报出；回的不是句子时用通用那句。
 */
export function useTaskWindows(
  enabled: boolean,
  dispatchLive: (action: LiveAction) => void,
): {
  readonly windowed: ReadonlySet<string>;
  readonly openInWindow: ((session: UiSession) => void) | undefined;
} {
  const [windowed, setWindowed] = useState<ReadonlySet<string>>(NONE);
  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    return subscribeTaskWindows((ids) => setWindowed(new Set(ids)));
  }, [enabled]);
  const openInWindow = useMemo(() => {
    if (!enabled || !taskWindowsAvailable()) {
      return undefined;
    }
    return (session: UiSession) => {
      void openTaskInNewWindow(session, session.preview ?? '').catch((reason: unknown) => {
        dispatchLive({
          type: 'error',
          message: typeof reason === 'string' && reason !== '' ? reason : '对话无法打开，请重试。',
        });
      });
    };
  }, [enabled, dispatchLive]);
  return { windowed: enabled ? windowed : NONE, openInWindow };
}

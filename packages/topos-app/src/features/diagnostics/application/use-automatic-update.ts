import { useEffect, useState } from 'react';
import { desktopUpdateAdapter } from '@/platform/desktop/desktop-system.js';
import { useOnlineUpdate } from './use-online-update.js';
import { scheduleAutomaticUpdates } from './automatic-update.js';

export function useAutomaticUpdate() {
  const [adapter] = useState(desktopUpdateAdapter);
  const update = useOnlineUpdate(true, adapter);
  const enabled = update.state.automatic !== false && update.state.automaticSupported === true;
  useEffect(() => {
    if (!enabled || !adapter) {
      return;
    }
    return scheduleAutomaticUpdates(adapter);
  }, [adapter, enabled]);
  return update;
}

/** 与窗口组合一起常驻，侧栏收起或设置页打开不重置检查时钟。 */
export function AutomaticUpdateScheduler() {
  useAutomaticUpdate();
  return null;
}

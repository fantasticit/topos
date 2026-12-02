import { useEffect } from 'react';
import { useOnlineUpdate } from './use-online-update.js';
import { scheduleAutomaticUpdates } from './automatic-update.js';

/** 更新桥接由界面层经原生适配器取得后注入；应用层不直接接触平台。 */
export function useAutomaticUpdate(
  adapter: ((action: string, enabled?: boolean) => Promise<unknown>) | undefined,
) {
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

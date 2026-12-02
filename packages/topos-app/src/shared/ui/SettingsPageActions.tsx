import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 页面操作由设置壳承载，避免页面另起一行重复页头。 */
export const SettingsPageActionsHost = createContext<HTMLElement | null>(null);

export function SettingsPageActions(props: { visible: boolean; children: ReactNode }) {
  const host = useContext(SettingsPageActionsHost);
  if (!props.visible) {
    return null;
  }
  return host === null ? props.children : createPortal(props.children, host);
}

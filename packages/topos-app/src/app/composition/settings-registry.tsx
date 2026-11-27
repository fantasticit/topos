import { createContext, useContext, type ReactNode } from 'react';
import type { SettingsPageRegistration } from '@/shared/lib/settings-page.js';
export {
  defineSettingsPages,
  type SettingsPageContext,
  type SettingsPageRegistration,
} from '@/shared/lib/settings-page.js';
const Pages = createContext<readonly SettingsPageRegistration[]>([]);
export function SettingsPagesProvider(props: {
  readonly pages: readonly SettingsPageRegistration[];
  readonly children: ReactNode;
}) {
  return <Pages.Provider value={props.pages}>{props.children}</Pages.Provider>;
}
export function useSettingsPages(): readonly SettingsPageRegistration[] {
  return useContext(Pages);
}

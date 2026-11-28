import type { MainRoute } from './nav.js';
import type { SettingsPane } from '@/shared/lib/settings-page.js';

export interface PluginConfigLocation {
  readonly pluginId: string;
  readonly returnSettings?: { readonly pane: SettingsPane; readonly title: string } | undefined;
}

export interface NavigationLocation {
  route: MainRoute;
  workspaceId: string;
  sessionId: string | null;
  settings?: { pane: string; section?: string | undefined } | undefined;
  pluginConfig?: PluginConfigLocation | undefined;
  views?: Readonly<Record<string, string | null>>;
}

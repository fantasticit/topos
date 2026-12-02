import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { mountAutomationSurface } from './standalone.js';
export function mountPluginSurface(element: HTMLElement, client?: PluginSurfaceClient) {
  return mountAutomationSurface(element, client, 'settings');
}

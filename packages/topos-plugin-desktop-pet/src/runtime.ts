import type { Tool, ToolExtension } from '@topos/core';

import { createDesktopPetInstallTool } from './tool.js';

export const DESKTOP_PET_CONFIG_KEY = 'topos.desktop-pet';

export interface DesktopPetConfig {
  readonly home: string;
}

export function desktopPetToolExtension(): ToolExtension {
  return ({ config }): readonly Tool[] => {
    const own = config.extensions?.[DESKTOP_PET_CONFIG_KEY] as DesktopPetConfig | undefined;
    return own === undefined ? [] : [createDesktopPetInstallTool(own.home)];
  };
}

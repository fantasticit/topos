import type { Tool, ToolExtension } from '@topos/core';
import { runContribution } from '@topos/plugin-node-api';

import { createDesktopPetInstallTool } from './tool.js';

export const DESKTOP_PET_CONFIG_KEY = 'topos.desktop-pet';

export interface DesktopPetConfig {
  readonly home: string;
}

export const DESKTOP_PET_RUN_CONTRIBUTION = 'desktop-pet.runtime';

/** 桌宠自己从通用运行上下文取得用户数据根；组合根不再认识它的配置键。 */
export const desktopPetRunContribution = runContribution({
  materialize({ workspace }) {
    return {
      extensions: {
        [DESKTOP_PET_CONFIG_KEY]: Object.freeze({ home: workspace.process.home }),
      },
    };
  },
});

export function desktopPetToolExtension(): ToolExtension {
  return ({ config }): readonly Tool[] => {
    const own = config.extensions?.[DESKTOP_PET_CONFIG_KEY] as DesktopPetConfig | undefined;
    return own === undefined ? [] : [createDesktopPetInstallTool(own.home)];
  };
}

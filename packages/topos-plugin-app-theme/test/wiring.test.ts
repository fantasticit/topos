import { describe, expect, it } from 'vitest';

import type { ToolExtensionContext } from '@topos/core';
import {
  PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY,
  type PluginClientAppearanceAccess,
} from '@topos/plugin-node-api';

import { APP_THEME_TOOL_NAMES } from '@/config.js';
import { appThemeToolExtension } from '@/runtime.js';

const APPEARANCE: PluginClientAppearanceAccess = {
  read: () => ({}),
  write: () => undefined,
  changed: () => undefined,
};

function toolsOf(options: {
  readonly appearance?: PluginClientAppearanceAccess;
  readonly ask?: boolean;
}): readonly string[] {
  const extensions =
    options.appearance === undefined
      ? {}
      : { [PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY]: options.appearance };
  const context = {
    run: {
      signal: undefined,
      session: {
        workspace: {
          process: { home: '/nowhere', pathResolver: {} },
          scope: { root: '/workspace' },
        },
      },
    },
    config: {
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      extensions,
      ...(options.ask === true ? { ask: async () => ({ outcome: 'cancelled' as const }) } : {}),
    },
    knownToolNames: () => [],
  } as unknown as ToolExtensionContext;
  return appThemeToolExtension()(context).map((tool) => tool.name);
}

describe('客户端外观平台能力', () => {
  it('平台能力与提问通道都存在时，四件工具一起装上', () => {
    expect(toolsOf({ appearance: APPEARANCE, ask: true })).toEqual([...APP_THEME_TOOL_NAMES]);
  });

  it('无客户端外观能力时明确降级为不贡献', () => {
    expect(toolsOf({ ask: true })).toEqual([]);
  });

  it('无人可确认写操作时明确降级为不贡献', () => {
    expect(toolsOf({ appearance: APPEARANCE })).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';

import type { Tool, ToolContext, ToolExtensionContext } from '@topos/core';
import {
  PLUGIN_CLIENT_APPEARANCE_CONFIG_KEY,
  type PluginClientAppearanceAccess,
} from '@topos/plugin-node-api';

import { APP_THEME_CHOICES, APP_THEME_TOOL_NAMES } from '@/config.js';
import { appThemeToolExtension } from '@/runtime.js';

const APPEARANCE: PluginClientAppearanceAccess = {
  read: () => ({}),
  write: () => undefined,
  changed: () => undefined,
};

function toolsOf(options: {
  readonly appearance?: PluginClientAppearanceAccess;
  readonly ask?: boolean;
}): readonly Tool[] {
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
      ...(options.ask === true
        ? { ask: async () => ({ outcome: 'answered' as const, choiceId: APP_THEME_CHOICES.yes }) }
        : {}),
    },
    knownToolNames: () => [],
    expertToolNames: () => undefined,
  } as unknown as ToolExtensionContext;
  return appThemeToolExtension()(context);
}

describe('客户端外观平台能力', () => {
  it('平台能力与提问通道都存在时，四件工具一起装上', () => {
    const tools = toolsOf({ appearance: APPEARANCE, ask: true });
    expect(tools.map((tool) => tool.name)).toEqual([...APP_THEME_TOOL_NAMES]);
    expect(tools.map((tool) => tool.uiPresentation)).toEqual([
      { title: '查看主题', tone: 'indigo', icon: 'palette' },
      { title: '新建主题', tone: 'indigo', icon: 'pen-line' },
      { title: '切换主题', tone: 'indigo', icon: 'paintbrush' },
      { title: '调整排版', tone: 'indigo', icon: 'type' },
    ]);
  });

  it('无客户端外观能力时明确降级为不贡献', () => {
    expect(toolsOf({ ask: true })).toEqual([]);
  });

  it('无人可确认写操作时明确降级为不贡献', () => {
    expect(toolsOf({ appearance: APPEARANCE })).toEqual([]);
  });

  it('工具通过平台端口读取、写入并通知客户端外观', async () => {
    const writes: Readonly<Record<string, unknown>>[] = [];
    let changes = 0;
    const appearance: PluginClientAppearanceAccess = {
      read: () => ({ scheme: 'light' }),
      write: (patch) => {
        writes.push(patch);
      },
      changed: () => {
        changes += 1;
      },
    };
    const tools = toolsOf({ appearance, ask: true });
    const list = tools.find((tool) => tool.name === 'theme_list');
    const apply = tools.find((tool) => tool.name === 'theme_apply');
    if (list === undefined || apply === undefined) {
      throw new Error('主题插件没有贡献预期工具');
    }

    await list.execute({}, {} as ToolContext);
    await apply.execute({ scheme: 'dark' }, {
      policy: { mode: 'workspace-write', workspaceRoot: '/workspace' },
    } as ToolContext);

    expect(writes).toEqual([{ scheme: 'dark' }]);
    expect(changes).toBe(1);
  });
});

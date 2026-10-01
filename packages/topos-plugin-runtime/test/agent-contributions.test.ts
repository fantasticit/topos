import type { ToolExtension } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import {
  agentExtensionContribution,
  runInterceptorContribution,
  toolExtensionContribution,
} from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry, materializeAgentContributions } from '@/index.js';

describe('agent contributions', () => {
  it('没有贡献表时才允许组合根走旧装配', () => {
    expect(materializeAgentContributions(undefined)).toEqual({
      catalogActive: false,
      toolExtensions: [],
      agentExtensions: [],
      runInterceptors: [],
    });
  });

  it('空贡献表仍是权威目录，不得被误判成没有目录', () => {
    expect(materializeAgentContributions(createPluginContributionRegistry())).toEqual({
      catalogActive: true,
      toolExtensions: [],
      agentExtensions: [],
      runInterceptors: [],
    });
  });

  it('只按通用贡献形状投影并按对象身份去重', () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    const tool: ToolExtension = () => [];
    const agent: AgentExtension = () => undefined;
    const interceptor: RunInterceptor = { id: 'fixture', order: 100, attach: () => undefined };
    registry.register(plugin, 'tool', 'one', toolExtensionContribution(tool));
    registry.register(plugin, 'tool', 'two', toolExtensionContribution(tool));
    registry.register(plugin, 'interceptor', 'agent', agentExtensionContribution(agent));
    registry.register(plugin, 'interceptor', 'run', runInterceptorContribution(interceptor));

    expect(materializeAgentContributions(registry)).toEqual({
      catalogActive: true,
      toolExtensions: [tool],
      agentExtensions: [agent],
      runInterceptors: [interceptor],
    });
  });

  it('组合根给出启用所有者集合时，停用插件的全部 agent 贡献都不可见', () => {
    const registry = createPluginContributionRegistry();
    const enabled = { id: '@fixture/enabled', version: '1.0.0', generation: 1 };
    const disabled = { id: '@fixture/disabled', version: '1.0.0', generation: 1 };
    const enabledTool: ToolExtension = () => [];
    const disabledTool: ToolExtension = () => [];
    registry.register(enabled, 'tool', 'enabled', toolExtensionContribution(enabledTool));
    registry.register(disabled, 'tool', 'disabled', toolExtensionContribution(disabledTool));

    expect(materializeAgentContributions(registry, new Set([enabled.id]))).toMatchObject({
      catalogActive: true,
      toolExtensions: [enabledTool],
    });
  });

  it('迁移期部署策略可按通用贡献键压制单项，不需要物化器认识插件', () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    const kept: ToolExtension = () => [];
    const blocked: ToolExtension = () => [];
    registry.register(plugin, 'tool', 'kept', toolExtensionContribution(kept));
    registry.register(plugin, 'tool', 'blocked', toolExtensionContribution(blocked));

    expect(
      materializeAgentContributions(registry, undefined, new Set(['tool:blocked'])),
    ).toMatchObject({
      catalogActive: true,
      toolExtensions: [kept],
    });
  });
});

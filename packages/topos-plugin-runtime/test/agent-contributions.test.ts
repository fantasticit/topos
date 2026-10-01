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
});

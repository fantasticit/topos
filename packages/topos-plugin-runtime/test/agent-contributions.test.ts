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

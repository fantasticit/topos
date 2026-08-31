import type { PluginPresentationManifest } from '@topos/ui-extension';

export const presentation: PluginPresentationManifest = {
  toolPatterns: [
    {
      prefix: 'mcp__',
      separator: '__',
      labelPrefix: 'MCP',
      tone: 'indigo',
      icon: 'plug',
      output: 'markdown',
    },
  ],
};

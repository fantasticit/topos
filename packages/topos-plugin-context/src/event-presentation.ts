import type { PluginEventPresentation } from '@topos/core';

export const CONTEXT_EVENT_PRESENTATION: PluginEventPresentation = {
  id: 'context.pressure',
  eventType: 'context.pressure',
  summarize(event) {
    if (event.type !== 'context.pressure') {
      return undefined;
    }
    return [
      {
        text: `上下文用量约 ${event.estimatedTokens} token，已达上限 ${event.limitTokens} 的 ${Math.round(event.thresholdRatio * 100)}%（阈值 ${event.thresholdTokens}）。`,
        tone: 'warning',
      },
    ];
  },
};

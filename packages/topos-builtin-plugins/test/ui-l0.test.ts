/** 官方 L0 生产者归发行侧验收，不再由 App 用源码正则推测插件实现。 */
import { describe, expect, it } from 'vitest';
import { PRESENTATION_FIELD, type AgentEvent } from '@topos/core/protocol';
import { jobSettledDisplayEvent } from '@topos/plugin-work';
import { imageGeneratedEvent } from '@topos/plugin-image-generation';
import { memoryContextDisplayEvent } from '@topos/plugin-memory';
import type { ExtensionDisplay } from '@topos/core/extension';

function displayOf(event: AgentEvent): ExtensionDisplay {
  if (!('payload' in event) || typeof event.payload !== 'object' || event.payload === null) {
    throw new Error('L0 事件缺少载荷');
  }
  const display = (event.payload as Record<string, unknown>)[
    PRESENTATION_FIELD
  ] as ExtensionDisplay;
  expect(typeof display.title).toBe('string');
  expect(typeof display.icon).toBe('string');
  expect(typeof display.tone).toBe('string');
  expect(display.blocks?.length).toBeGreaterThan(0);
  return display;
}

describe('发行插件的真实 L0 事件', () => {
  it('后台作业的三种终态都携带原始结果，取消不会被呈现为完成', () => {
    const displays = (['done', 'failed', 'cancelled'] as const).map((status) => {
      const output = `fixture-${status}`;
      const display = displayOf(jobSettledDisplayEvent({ workId: 'job-1', status, output }));
      expect(display.blocks).toContainEqual({ kind: 'text', text: output, format: 'plain' });
      return display;
    });
    expect(new Set(displays.map((one) => one.state)).size).toBe(displays.length);
  });

  it('生成图像通过 L0 保留描述而不依赖私有 App 渲染器', () => {
    const prompt = 'fixture-image-description';
    const display = displayOf(
      imageGeneratedEvent({ at: 'image.png', mediaType: 'image/png', byteLength: 10, prompt }),
    );
    expect(display.blocks).toContainEqual({ kind: 'text', text: prompt, format: 'plain' });
  });

  it('记忆降级与预算截断均形成可呈现事件，不退化为内部标识', () => {
    const base = {
      text: '',
      query: '',
      runId: 'run-1',
      turnId: 'turn-1',
      records: [],
      budget: { limitTokens: 100, usedTokens: 0, truncated: false },
      fallback: ['fixture-unavailable'],
    };
    const degraded = displayOf(memoryContextDisplayEvent(base));
    const truncated = displayOf(
      memoryContextDisplayEvent({
        ...base,
        fallback: [],
        budget: { ...base.budget, truncated: true },
      }),
    );
    expect(degraded.title).not.toBe(truncated.title);
    expect(degraded.initiallyExpanded).toBe(false);
    expect(truncated.initiallyExpanded).toBe(false);
  });
});

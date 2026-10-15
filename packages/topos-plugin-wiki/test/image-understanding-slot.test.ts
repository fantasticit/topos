import type { PluginPlatformHostConfig } from '@topos/plugin-node-api';
import {
  PLUGIN_EXTENSION_SLOTS_CONFIG_KEY,
  PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  WIKI_IMAGE_UNDERSTANDING_SLOT,
  wikiImageUnderstandingAvailable,
} from '@/image-understanding-slot.js';

function configWith(values: readonly unknown[]): PluginPlatformHostConfig {
  return {
    extensions: {
      [PLUGIN_EXTENSION_SLOTS_CONFIG_KEY]: {
        consumers: (id: string) =>
          id === WIKI_IMAGE_UNDERSTANDING_SLOT
            ? values.map((value, index) => ({
                owner: {
                  id: `fixture-${String(index)}`,
                  version: '1.0.0',
                  generation: 1,
                },
                value: () => value,
                release() {},
              }))
            : [],
      },
    },
  };
}

describe('知识库图像理解扩展槽', () => {
  it('任一合法提供方确认可用即启用图片说明', () => {
    const unavailable = vi.fn(() => false);
    const available = vi.fn(() => true);
    const config = configWith([
      { isAvailable: unavailable },
      { isAvailable: available },
      { other: true },
    ]);

    expect(wikiImageUnderstandingAvailable(config)).toBe(true);
    expect(unavailable).toHaveBeenCalledWith(config);
    expect(available).toHaveBeenCalledWith(config);
  });

  it('无槽、无合法提供方或提供方不可用时明确降级', () => {
    expect(wikiImageUnderstandingAvailable({})).toBe(false);
    expect(wikiImageUnderstandingAvailable(configWith([{ other: true }]))).toBe(false);
    expect(wikiImageUnderstandingAvailable(configWith([{ isAvailable: () => false }]))).toBe(false);
  });

  it('只把平台配置交给提供方，不要求知识库解释模型槽', () => {
    const modelAccess = Object.freeze({ isBound: vi.fn(() => true) });
    const config = configWith([
      { isAvailable: (host: PluginPlatformHostConfig) => host === config },
    ]);
    const withModels = {
      extensions: {
        ...config.extensions,
        [PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY]: modelAccess,
      },
    };

    expect(wikiImageUnderstandingAvailable(withModels)).toBe(false);
    expect(modelAccess.isBound).not.toHaveBeenCalled();
  });
});

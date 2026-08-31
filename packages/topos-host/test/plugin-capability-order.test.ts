import { describe, expect, it } from 'vitest';
import { capabilityEnabledSet } from '@/host-capabilities.js';

describe('插件能力依赖不依赖发现顺序', () => {
  it('后发现的地基先解析，循环仍关闭', () => {
    const plugins = [
      { pluginId: 'dependent', contribution: { id: 'dependent', requires: ['base'] } },
      { pluginId: 'base', contribution: { id: 'base', requires: [] } },
      { pluginId: 'cycle-a', contribution: { id: 'cycle-a', requires: ['cycle-b'] } },
      { pluginId: 'cycle-b', contribution: { id: 'cycle-b', requires: ['cycle-a'] } },
    ];
    const enabled = capabilityEnabledSet({ env: {}, disabled: new Set(), plugins });
    expect(enabled.has('dependent')).toBe(true);
    expect(enabled.has('cycle-a')).toBe(false);
    expect(enabled.has('cycle-b')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { contextPolicyOf, contextWindowFromEnvironment } from '@/runtime-policy';

describe('上下文策略由插件拥有', () => {
  it('CLI 原始环境事实由插件解析，空白与非法窗口不产生配置', () => {
    expect(contextWindowFromEnvironment({ TOPOS_MODEL_CONTEXT_WINDOW: ' 64000 ' })).toBe(64000);
    expect(contextWindowFromEnvironment({ TOPOS_MODEL_CONTEXT_WINDOW: '0' })).toBeUndefined();
    expect(contextWindowFromEnvironment({ TOPOS_MODEL_CONTEXT_WINDOW: 'bad' })).toBeUndefined();
    expect(contextWindowFromEnvironment({})).toBeUndefined();
  });
  it('桌面未声明窗口只提醒，绝不以假定值驱动压缩', () => {
    expect(contextPolicyOf({ hostKind: 'desktop', lifecycleId: 'life' })).toEqual({
      limitTokens: 1_000_000,
      limitSource: 'assumed',
      mode: 'notify',
      lifecycleId: 'life',
    });
  });
  it('桌面已知窗口默认自动压缩，显式关闭优先', () => {
    expect(
      contextPolicyOf({ hostKind: 'desktop', lifecycleId: 'life', contextWindow: 128_000 })?.mode,
    ).toBe('auto');
    expect(
      contextPolicyOf({
        hostKind: 'desktop',
        lifecycleId: 'life',
        contextWindow: 128_000,
        autoCompact: false,
      })?.mode,
    ).toBe('notify');
  });
  it('CLI 无窗口不安装；有窗口也只提醒', () => {
    expect(contextPolicyOf({ hostKind: 'cli', lifecycleId: 'life' })).toBeUndefined();
    expect(
      contextPolicyOf({ hostKind: 'cli', lifecycleId: 'life', contextWindow: 500 })?.mode,
    ).toBe('notify');
  });
  it.each([0, -1, 0.1, Number.NaN])('非法窗口 %s 按未配置处理', (contextWindow) => {
    expect(
      contextPolicyOf({ hostKind: 'desktop', lifecycleId: 'life', contextWindow })?.limitSource,
    ).toBe('assumed');
  });
});

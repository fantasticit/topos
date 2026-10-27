import { expectTypeOf, it } from 'vitest';
import type { PluginControlContext, PluginControlContribution, PluginIdentity } from '@/index.js';

it('公开控制契约提供可选的只读调用者身份，处理器使用同一上下文', () => {
  expectTypeOf<Pick<PluginControlContext, 'peerCaller'>>().toEqualTypeOf<{
    readonly peerCaller?: PluginIdentity | undefined;
  }>();
  expectTypeOf<
    Parameters<PluginControlContribution['handle']>[0]
  >().toEqualTypeOf<PluginControlContext>();
});

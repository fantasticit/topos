import { describe, expectTypeOf, it } from 'vitest';

import type { DocumentRenderAccess, PluginRunContext, PluginRunContribution } from '@/index.js';

describe('文档渲染平台资源', () => {
  it('经运行上下文交付、经 platformNeeds 申请；接口里没有格式词', () => {
    expectTypeOf<PluginRunContext['documentRender']>().toEqualTypeOf<
      DocumentRenderAccess | undefined
    >();
    expectTypeOf<
      NonNullable<PluginRunContribution['platformNeeds']>['documentRender']
    >().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<keyof DocumentRenderAccess>().toEqualTypeOf<'status' | 'supports' | 'render'>();
  });
});

import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  runContribution,
  type PluginAuxiliaryModelAccess,
  type PluginRunContext,
} from '@/index.js';

const MODEL_FACTS: PluginRunContext['model'] = { contextWindowTokens: 128_000 };
const POLICY_FACTS: PluginRunContext['policy'] = { automaticModelHistoryRewrite: true };

function assertReadonly(context: PluginRunContext): void {
  // @ts-expect-error 通用运行事实只能由组合根构造，插件不得改写。
  context.model = {};
  // @ts-expect-error 模型窗口是只读事实。
  context.model.contextWindowTokens = 64_000;
  // @ts-expect-error 历史改写策略是只读事实。
  context.policy.automaticModelHistoryRewrite = false;
}

function assertNoCredentialSurface(access: PluginAuxiliaryModelAccess): void {
  // @ts-expect-error owner-scoped 调用面没有无约束的解析入口；自有协议只能通过已授权槽的绑定回调。
  void access.resolve;
  // @ts-expect-error 调用面自身不携带凭据。
  void access.apiKey;
}

describe('插件通用运行上下文', () => {
  it('公共入口暴露最小模型与策略事实', async () => {
    expectTypeOf<PluginRunContext['model']>().toEqualTypeOf<{
      readonly contextWindowTokens?: number | undefined;
    }>();
    expectTypeOf<PluginRunContext['policy']>().toEqualTypeOf<{
      readonly automaticModelHistoryRewrite?: boolean | undefined;
    }>();
    expectTypeOf<PluginRunContext['auxiliaryModels']>().toEqualTypeOf<
      PluginAuxiliaryModelAccess | undefined
    >();

    const contribution = runContribution({
      materialize: ({ model, policy }) => ({
        extensions: {
          fixture: {
            contextWindowTokens: model.contextWindowTokens,
            automaticModelHistoryRewrite: policy.automaticModelHistoryRewrite,
          },
        },
      }),
    });

    expect(
      await contribution.materialize({
        model: MODEL_FACTS,
        policy: POLICY_FACTS,
      } as PluginRunContext),
    ).toEqual({
      extensions: {
        fixture: {
          contextWindowTokens: 128_000,
          automaticModelHistoryRewrite: true,
        },
      },
    });
  });

  it('允许组合根用空对象明确表达事实未知，不引入宿主判别字段', () => {
    const unknownModel: PluginRunContext['model'] = {};
    const unspecifiedPolicy: PluginRunContext['policy'] = {};
    // @ts-expect-error 组合根必须显式给出两个事实对象，即使它们都是空的。
    const missingFacts: PluginRunContext = {
      workspace: {} as never,
      experts: {} as never,
      expertPackages: [],
    };
    const forbiddenHostKind: PluginRunContext['model'] = {
      // @ts-expect-error 通用协议不暴露宿主类型判别字段。
      hostKind: 'desktop',
    };

    expect({ unknownModel, unspecifiedPolicy }).toEqual({
      unknownModel: {},
      unspecifiedPolicy: {},
    });
    void missingFacts;
    void forbiddenHostKind;
    void assertReadonly;
    void assertNoCredentialSurface;
  });
});

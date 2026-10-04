/**
 * **装配面：给了本包那份配置就有那件工具，没给就一件都没有。**
 *
 * 这一条不是形式主义。历史上本仓真出过它的反面：装上一件问了必然失败的工具，
 * 模型会反复重试直到把步数耗光（用户实测「十四次调用」那一回）。
 *
 * ## 拆包之后这份用例守的新形态：**某一半静默消失**
 *
 * 从前一个包装两件工具，判据是「端口上有哪几个方法」。现在是两个包各装一件，判据变成
 * 「组合根给没给这个包的配置」。新的失败形态很具体：接线时漏掉本包那一行，模型手里就
 * 少一件工具，**界面上一切正常、一处都不报错**。因此这里同时钉住两头——给了就有、
 * 没给就没有——以及那个键**必须来自常量**：抄错一个字的后果同样是整块安静地不装。
 */
import { describe, expect, it } from 'vitest';
import {
  PLUGIN_MODEL_BINDINGS_CONFIG_KEY,
  type PluginModelBindingAccess,
} from '@topos/plugin-node-api';

import {
  IMAGE_GENERATION_CONFIG_KEY,
  IMAGE_GENERATION_MODEL_SLOT,
  imageGenerationToolExtension,
} from '@/runtime.js';
import { IMAGE_GENERATION_TOOL_NAME } from '@/types.js';

function toolsOf(config: unknown) {
  return imageGenerationToolExtension()({
    config,
    run: { signal: new AbortController().signal },
  } as never);
}

function namesOf(config: unknown): readonly string[] {
  return toolsOf(config).map((tool) => tool.name);
}

const BINDING_ACCESS: PluginModelBindingAccess = {
  resolve: (key) =>
    key === IMAGE_GENERATION_CONFIG_KEY
      ? {
          profile: {
            id: 'image-model',
            channelId: 'channel-1',
            displayName: 'Image model',
            baseUrl: 'http://127.0.0.1:4010/v1',
            remoteModelId: 'image-model',
            auth: 'bearer',
            purpose: 'image-generation',
            fillUsage: [],
            inputModalities: ['text'],
            outputModalities: ['image'],
            defaults: { purpose: 'image-generation' },
          },
          apiKey: 'secret',
        }
      : undefined,
};

describe('装不装那件工具', () => {
  it('只凭平台通用模型绑定资源自行装配，不要求宿主注入本插件端口', () => {
    const tools = toolsOf({
      extensions: { [PLUGIN_MODEL_BINDINGS_CONFIG_KEY]: BINDING_ACCESS },
    });
    expect(tools.map((tool) => tool.name)).toEqual([IMAGE_GENERATION_TOOL_NAME]);
    expect(tools[0]?.uiPresentation).toEqual({
      title: '生成图像',
      tone: 'violet',
      icon: 'image',
    });
  });

  it('平台资源里没有本插件声明的绑定时不装工具', () => {
    const access: PluginModelBindingAccess = { resolve: () => undefined };
    expect(namesOf({ extensions: { [PLUGIN_MODEL_BINDINGS_CONFIG_KEY]: access } })).toEqual([]);
  });

  it('没给平台资源即一件都不装——装一条问了必然失败的路比没有更糟', () => {
    expect(namesOf({})).toEqual([]);
    expect(namesOf({ extensions: {} })).toEqual([]);
  });
});

describe('本包对宿主声明的那个模型槽', () => {
  /**
   * **槽键与配置键必须是同一个串。** 两个串的后果是：用户在插件页上把模型指派给了
   * 甲，而装配去读乙——能力页显示「已配置」，工具却始终不在模型手里，且没有任何一处
   * 说得出为什么。这正是拆包要消灭的那种「说不出话的空状态」。
   */
  it('槽键就是配置键，不是另一个串', () => {
    expect(IMAGE_GENERATION_MODEL_SLOT.key).toBe(IMAGE_GENERATION_CONFIG_KEY);
  });

  /**
   * **两个包的槽键不许相同。** 相同的话，用户在插件页上为图像生成挑一个模型，会顺手
   * 把图像理解那一格也改掉——那是两次不同的授权、两份不同的账单，也正是把它们拆成两个
   * 包要表达的事。这一条落在本包这一侧，用字面量而不是引另一个包：引过去就得让本包
   * 依赖它，而两个包之间刻意没有任何依赖。
   */
  it('与图像理解那一块不是同一个键', () => {
    expect(IMAGE_GENERATION_MODEL_SLOT.key).not.toBe('topos.image-understanding');
  });

  /**
   * 槽上那两句是**用户读得到的字**，会原样出现在「插件」页那张卡片上。这里不断言具体
   * 措辞（那是表现层，改一次文案不该变红），只钉住**它们不是空的**——空的那一格在界面上
   * 就是一个没有名字的下拉框。
   */
  it('槽上带着给人看的名字与一句说明', () => {
    expect(IMAGE_GENERATION_MODEL_SLOT.label.length).toBeGreaterThan(0);
    expect((IMAGE_GENERATION_MODEL_SLOT.hint ?? '').length).toBeGreaterThan(0);
  });

  it('只接受图像生成用途，或明确具有图像输出能力的对话模型', () => {
    expect(IMAGE_GENERATION_MODEL_SLOT.requirements.anyOf).toEqual([
      { purpose: 'image-generation', inputModalities: ['text'], outputModalities: ['image'] },
      { purpose: 'chat', inputModalities: ['text'], outputModalities: ['image'] },
    ]);
  });
});

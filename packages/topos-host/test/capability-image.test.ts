/**
 * **图像那两块在插件页上要看得见、拨得动，而且各自说得出自己缺什么。**
 *
 * ## 这里从前是一格
 *
 * 那一格叫 `vision`，它的「还差一件配置」只能写成「尚未指定视觉**或**生图模型」。
 * 于是一个只配了看图的用户看到一行写着「已启用」的能力，而 `image_generate` 不在模型
 * 手里，**没有任何一处说得出为什么**。一格表达不了两件事——这份用例守的正是那句
 * 「两块各说各的」。
 *
 * ## 那句话现在是**算出来的**，不是手写的
 *
 * 每块能力手写一个 `needsConfig` 字符串的形态，会在加第三块能力时被忘掉，而漏掉的
 * 现象与上面那条一模一样：一行「已启用」，模型手里一件工具都没有。现在它由
 * 「声明了模型槽、而槽没绑」自动生成，因此下面几条同时也在守那条通用规则。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { IMAGE_GENERATION_MODEL_SLOT } from '@topos/plugin-image-generation';
import { IMAGE_UNDERSTANDING_MODEL_SLOT } from '@topos/plugin-image-understanding';

import { capabilityBlocksOf, capabilityStatesOf } from '@/host-capabilities.js';

import { createKernelPluginRegistry, activateKernelPluginDefinitions } from '@topos/core';
import { BUILTIN_PLUGIN_MODULES } from '@topos/builtin-plugins';
const registry = createKernelPluginRegistry();
beforeAll(async () => {
  await activateKernelPluginDefinitions(registry, BUILTIN_PLUGIN_MODULES, {
    provenance: 'builtin',
  });
});
afterAll(() => registry.dispose());

const SEEING = IMAGE_UNDERSTANDING_MODEL_SLOT.key;
const DRAWING = IMAGE_GENERATION_MODEL_SLOT.key;

function stateOf(input: Parameters<typeof capabilityStatesOf>[0], id: string) {
  const found = capabilityStatesOf({ ...input, plugins: registry.capabilities }).find(
    (one) => one.id === id,
  );
  if (found === undefined) {
    throw new Error(`能力块 ${id} 不在解析结果里`);
  }
  return found;
}

describe('图像那两块在能力块清单里', () => {
  it('是两格不是一格，各自指向自己那个包', () => {
    const seeing = capabilityBlocksOf(registry.capabilities).find(
      (one) => one.id === 'image-understanding',
    );
    const drawing = capabilityBlocksOf(registry.capabilities).find(
      (one) => one.id === 'image-generation',
    );

    expect(seeing?.packageName).toBe('@topos/plugin-image-understanding');
    expect(drawing?.packageName).toBe('@topos/plugin-image-generation');
  });

  it('都没被钉死——关掉界面一点都不空，那件工具只是从模型手里消失', () => {
    for (const id of ['image-understanding', 'image-generation']) {
      const block = capabilityBlocksOf(registry.capabilities).find((one) => one.id === id);
      expect(block?.pinned).toBeUndefined();
      // 没有环境变量那一档：它的部署方开关就是模型指派本身。
      expect(block?.envKey).toBeUndefined();
    }
  });

  it('缺省开，用户拨掉之后是关的，而且只关被点的那一块', () => {
    const both = { env: {}, disabled: new Set<string>() };
    expect(stateOf(both, 'image-understanding').enabled).toBe(true);
    expect(stateOf(both, 'image-generation').enabled).toBe(true);

    const off = { env: {}, disabled: new Set(['image-generation']) };
    expect(stateOf(off, 'image-generation').enabled).toBe(false);
    expect(stateOf(off, 'image-understanding').enabled).toBe(true);
  });

  /**
   * **模型槽由插件包声明，宿主只是引它。** 抄一个字面量的后果是用户在界面上把模型
   * 指派给了甲，而装配去读乙——能力页显示「已配置」，工具却始终不在模型手里。
   */
  it('每一块把自己那个包声明的模型槽原样摆出来', () => {
    const seeing = stateOf({ env: {}, disabled: new Set() }, 'image-understanding');
    const drawing = stateOf({ env: {}, disabled: new Set() }, 'image-generation');

    expect(seeing.models?.map((one) => one.key)).toEqual([SEEING]);
    expect(drawing.models?.map((one) => one.key)).toEqual([DRAWING]);
  });
});

describe('两个开关在界面上分得开', () => {
  /**
   * **开着但没指派模型**——这正是用户会遇到的那个状态：插件页上写着"已启用"，
   * 模型手里却一件图像工具都没有。少了这句话，他只能猜是哪一边的问题。
   */
  it('开着、但没指派模型时，明说还缺什么，并指向界面上真实存在的位置', () => {
    const state = stateOf({ env: {}, disabled: new Set() }, 'image-understanding');

    expect(state.enabled).toBe(true);
    // 三段式的第三段：下一步在哪儿做。这里只钉「有没有指路」，不钉具体措辞。
    expect(state.needsConfig).toContain('模型档案');
    expect(state.models?.[0]?.profileId).toBeNull();
  });

  /**
   * **这一条是拆包最要紧的那一条。** 合成一格的时候，「任一格配过即算配过」让一台
   * 只配了看图的机器在生图那一侧保持沉默——用户报的就是这个。
   */
  it('只指派了图像理解时，图像生成那一块仍然说自己还缺模型', () => {
    const input = { env: {}, disabled: new Set<string>(), modelBindings: { [SEEING]: 'p1' } };

    expect(stateOf(input, 'image-understanding').needsConfig).toBeUndefined();
    expect(stateOf(input, 'image-generation').needsConfig).toBeDefined();
  });

  it('指派过就不再提示缺配置，并把选中的那个档案摆出来', () => {
    const state = stateOf(
      { env: {}, disabled: new Set(), modelBindings: { [SEEING]: 'p1' } },
      'image-understanding',
    );

    expect(state.needsConfig).toBeUndefined();
    expect(state.models?.[0]?.profileId).toBe('p1');
  });

  /**
   * **关着的时候不说"还差一件配置"**。那时用户要做的是先把它打开，而那句话会和
   * 开关本身的状态挤在同一行里互相矛盾。但**槽照样摆出来**——关着的块也配得了模型，
   * 下一轮打开就直接生效。
   */
  it('这一块关着时不提配置的事，但那个下拉照样在', () => {
    const state = stateOf(
      { env: {}, disabled: new Set(['image-understanding']) },
      'image-understanding',
    );

    expect(state.enabled).toBe(false);
    expect(state.needsConfig).toBeUndefined();
    expect(state.models?.length).toBe(1);
  });

  /** 不需要模型的块没有这两个字段——它们不是给每一行增加的信息。 */
  it('不需要模型的块既不带模型槽也不带那句话', () => {
    const state = stateOf({ env: {}, disabled: new Set() }, 'artifact');

    expect(state.needsConfig).toBeUndefined();
    expect(state.models).toBeUndefined();
  });
});

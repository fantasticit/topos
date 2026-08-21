/**
 * **视觉这一块在插件页上要看得见、拨得动，而且说得出自己缺什么。**
 *
 * ## 它此前刻意不在那张表上
 *
 * 理由当初写得很清楚：视觉的开关早就在「设置 → 模型」那一屏（指定 / 取消指定视觉
 * 与生图档案），再给一格就有**两个**都能让 `image_describe` 消失的地方，而界面上
 * 没有任何一处说得出这次是哪一个在起作用。
 *
 * 那个顾虑成立的前提是"界面说不出"。用户报的现象恰恰是它的反面：他在插件页上
 * **找不到生图**，也没有任何一处告诉他该去哪儿找——不给开关并没有消除歧义，
 * 只是把整块能力藏了起来。
 *
 * ## 于是两件事一起做
 *
 * 这一格照给，同时 `needsConfig` 让每一行说得出自己还缺什么。两个开关因此在界面上
 * **分得开**：这一格答"许不许用"，模型档案那一格答"用哪个模型"。这份用例钉的正是
 * 那句"分得开"——少了它，这次改动就退回成当初被否掉的那个方案。
 */
import { describe, expect, it } from 'vitest';

import { CAPABILITY_BLOCKS, capabilityStatesOf } from '@/host-capabilities.js';

function stateOf(input: Parameters<typeof capabilityStatesOf>[0], id = 'vision') {
  const found = capabilityStatesOf(input).find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`能力块 ${id} 不在解析结果里`);
  }
  return found;
}

describe('视觉这一块在能力块清单里', () => {
  it('在表上，且没被钉死——关掉它界面一点都不空，那两件工具只是从模型手里消失', () => {
    const block = CAPABILITY_BLOCKS.find((one) => one.id === 'vision');

    expect(block?.packageName).toBe('@topos/plugin-vision');
    expect(block?.pinned).toBeUndefined();
    // 没有环境变量那一档：它的部署方开关就是模型档案本身。
    expect(block?.envKey).toBeUndefined();
  });

  it('缺省开', () => {
    expect(stateOf({ env: {}, disabled: new Set() }).enabled).toBe(true);
  });

  it('用户拨掉之后是关的', () => {
    expect(stateOf({ env: {}, disabled: new Set(['vision']) }).enabled).toBe(false);
  });
});

describe('两个开关在界面上分得开', () => {
  /**
   * **开着但没配模型**——这正是用户会遇到的那个状态：插件页上写着"已启用"，
   * 模型手里却一件视觉工具都没有。少了这句话，他只能猜是哪一边的问题。
   */
  it('开着、但没指定模型档案时，明说还缺什么', () => {
    const state = stateOf({ env: {}, disabled: new Set(), configured: new Set() });

    expect(state.enabled).toBe(true);
    expect(state.needsConfig).toContain('设置');
  });

  it('配过模型档案就不再提示缺配置', () => {
    const state = stateOf({ env: {}, disabled: new Set(), configured: new Set(['vision']) });

    expect(state.needsConfig).toBeUndefined();
  });

  /**
   * **关着的时候不说"还差一件配置"**。那时用户要做的是先把它打开，而那句话会和
   * 开关本身的状态挤在同一行里互相矛盾。
   */
  it('这一块关着时不提配置的事', () => {
    const state = stateOf({ env: {}, disabled: new Set(['vision']), configured: new Set() });

    expect(state.enabled).toBe(false);
    expect(state.needsConfig).toBeUndefined();
  });

  /** 别的块没有这个字段——它是为"工具由另一处配置决定"的块准备的，不是给每一行加噪音。 */
  it('别的块不带这句话', () => {
    const state = stateOf({ env: {}, disabled: new Set(), configured: new Set() }, 'memory');

    expect(state.needsConfig).toBeUndefined();
  });
});

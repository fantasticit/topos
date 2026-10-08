/**
 * **授信确认卡片念的档位，与 core 声明的档位是同一个全集。**
 *
 * ## 这条用例补的是一句假注释
 *
 * `kernel-plugin-commands.ts` 里那句「这张表与宿主的 `KERNEL_REGISTER_KEYS` 必须同全集，
 * 有一条对账用例守着」，写下的时候**没有那条用例**——`KERNEL_REGISTER_KEYS` 在 core 的
 * `plugin/manifest.ts` 里是个未导出的 `const`，跨包根本拿不到。于是 core 扩到七档之后，
 * 桌面端停在五档整整一轮：
 *
 *  - `prompts` 与 `commands` 两档在卡片上**一行都不出现**。用户点「同意」时不知道自己
 *    批准了一段**进入每一次模型请求**的提示词。
 *  - `interceptors` 改成了 `{id, order}[]`，而界面那一侧仍用 `typeof === 'string'` 过滤，
 *    整档被滤空，卡片渲染成「拦截点：（无）」——**不是"没显示"，是一句主动的假话**，
 *    而拦截器改写每一条进模型的消息。
 *
 * 同一个插件，命令行念得清清楚楚，桌面端说另一套。
 *
 * ## 判据必须是**真的 import 那个常量**
 *
 * 在本包里再抄一份档位清单，等于把今天这个缺陷换个地方重犯：抄来的那份与 core 分叉时
 * 同样没有任何一处会红。因此这里直接 `import { KERNEL_REGISTER_KEYS } from '@topos/core'`
 * ——`@topos/core` 的根入口**只有用例引得到**（`src/` 那一侧由 ESLint 的
 * `no-restricted-imports` 与 `test/package/dependency-audit.test.ts` 两道各挡一遍），
 * 而 `vitest.alias.ts` 把它指到 core 的 `src`，所以对账对的是源码不是过期构建。
 */
import { describe, expect, it } from 'vitest';

import { KERNEL_REGISTER_KEYS, SAFETY_SECTION_ORDER } from '@topos/core';

import { kernelListingOf } from '@/features/capabilities/data/kernel-plugin-commands.js';
import {
  CARD_SAFETY_ORDER,
  KERNEL_REGISTER_CARD_KEYS,
} from '@/features/capabilities/ui/KernelPluginPane.js';

describe('卡片念的档位 = core 声明的档位', () => {
  /**
   * **逐档同序，不只是同集合。**
   *
   * 顺序也是契约：调整 core 的声明顺序后，桌面端必须同步调整展示顺序。
   */
  it('桌面端那张卡逐档同序地念完了 KERNEL_REGISTER_KEYS', () => {
    expect([...KERNEL_REGISTER_CARD_KEYS]).toEqual([...KERNEL_REGISTER_KEYS]);
  });

  /**
   * **解析那一层也要认得每一档。**
   *
   * 只对标签表不够：标签表齐了而 `registersOf` 少解一档，那一档在卡片上恒为「无」——
   * 与漏掉标签的现象一模一样，只是更难查。这里让它真的解析一次，数它交出来的键。
   */
  it('解析出来的那份注册表同样是七档，一档不少', () => {
    const listing = kernelListingOf({
      plugins: [{ id: 'acme', root: '/p', digest: 'sha256:x', state: 'unknown', registers: {} }],
      rejected: [],
    });

    expect(Object.keys(listing.plugins[0]?.registers ?? {}).sort()).toEqual(
      [...KERNEL_REGISTER_KEYS].sort(),
    );
  });

  /**
   * **对账的另一半：那个常量本身是活的。**
   *
   * 上面两条对着一张空表同样全绿。这一条钉住它确实还带着那两档结构化的档位——
   * 它们正是本轮出事的地方。
   */
  it('core 那张表非空，且结构化那两档还在里面', () => {
    expect([...KERNEL_REGISTER_KEYS]).toEqual(
      expect.arrayContaining(['interceptors', 'prompts', 'commands']),
    );
  });
});
describe('卡片的位置分界 = core 的安全约束位置', () => {
  it('分界值就是 core 的 SAFETY_SECTION_ORDER，一个字面量都不许自己定', () => {
    expect(CARD_SAFETY_ORDER).toBe(SAFETY_SECTION_ORDER);
  });
});

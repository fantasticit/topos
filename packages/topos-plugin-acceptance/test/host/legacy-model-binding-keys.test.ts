/**
 * **旧配置迁移表里那两个键，必须与两个插件包导出的模型槽键逐字相同。**
 *
 * `config.json` 里从前有 `visionId` / `imageGenId` 两个具名字段。它们在读盘归一那一步
 * 被折进通用绑定表（`system-config.ts` 的 `LEGACY_MODEL_BINDINGS`），而**折进哪个键**
 * 是 core 里写死的两个字符串——core 不许依赖任何插件包，所以它抄了一份。
 *
 * 抄一份的代价必须有守卫。漂了的现象很具体，而且**一处都不报错**：迁移把用户配好的
 * 档案写进一个没有任何人读的键，于是升级上来的机器"昨天还能看图，今天说自己看不了"。
 * 这一条是本仓唯一同时引得到 core 与两个插件包的地方（宿主是组合根），因此守卫落在这里。
 *
 * **它也是那张迁移表的删除条件的一半**：表删掉时，这份用例跟着删。
 */
import { describe, expect, it } from 'vitest';

import { LEGACY_MODEL_BINDINGS } from '@topos/core';
import { IMAGE_GENERATION_MODEL_SLOT } from '@topos/plugin-image-generation';
import { IMAGE_UNDERSTANDING_MODEL_SLOT } from '@topos/plugin-image-understanding';

describe('旧的两格指针迁到哪个键', () => {
  it('迁移表指向的正是两个插件包各自声明的那个槽', () => {
    expect(LEGACY_MODEL_BINDINGS.visionId).toBe(IMAGE_UNDERSTANDING_MODEL_SLOT.key);
    expect(LEGACY_MODEL_BINDINGS.imageGenId).toBe(IMAGE_GENERATION_MODEL_SLOT.key);
  });

  /**
   * **两个键不许相同。** 相同的话，一台旧机器上「看图用甲、生图用乙」会被折成一格，
   * 而现象是其中一块能力的模型被另一块悄悄改掉。
   */
  it('两个键不是同一个', () => {
    expect(LEGACY_MODEL_BINDINGS.visionId).not.toBe(LEGACY_MODEL_BINDINGS.imageGenId);
  });
});

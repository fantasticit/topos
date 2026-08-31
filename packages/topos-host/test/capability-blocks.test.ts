/**
 * **十五个能力块的开关：唯一一份真相。**
 *
 * 它们与运行时装进来的内核级插件是两种东西——编译期链接、由组合根装配、缺省全开，
 * 而且拨掉了随时拨得回来。因此
 * 「停用」在这里只可能是一件事：**下次运行不装**。这条与 `teamAdmin.select` 那条
 * 既有裁决同源（本轮的工具表与团章在 `createAgent` 那一刻就定死了，中途热插会让
 * 「模型可见即已记录」当场断掉）。
 *
 * 判据落在**解析结果**上而不是界面上：界面只是它的一个读者，命令行迟早是第二个。
 */
import { afterAll, describe, expect, it } from 'vitest';

import {
  capabilityBlocksOf,
  capabilityEnabledSet,
  capabilityStatesOf,
  type CapabilityState,
} from '@/host-capabilities.js';

import { createKernelPluginRegistry } from '@topos/core';
import { BUILTIN_PLUGIN_MODULES } from '@topos/builtin-plugins';
const registrar = createKernelPluginRegistry();
for (const definition of BUILTIN_PLUGIN_MODULES) {
  await definition.activate(
    registrar.forPlugin(definition.manifest.id, undefined, { provenance: 'builtin' }),
  );
}
const CAPABILITY_BLOCKS = capabilityBlocksOf(registrar.capabilities);
afterAll(() => registrar.dispose());

function stateOf(states: readonly CapabilityState[], id: string): CapabilityState {
  const found = states.find((one) => one.id === id);
  if (found === undefined) {
    throw new Error(`能力块 ${id} 不在解析结果里`);
  }
  return found;
}

function resolve(
  disabled: readonly string[] = [],
  env: Readonly<Record<string, string | undefined>> = {},
): readonly CapabilityState[] {
  return capabilityStatesOf({ env, disabled: new Set(disabled), plugins: registrar.capabilities });
}

describe('能力块清单', () => {
  it('十五块一个不少，且每块都指得出自己是哪个包——界面上要能把它与内核插件分开', () => {
    expect(CAPABILITY_BLOCKS.map((one) => one.id).sort()).toEqual([
      'app-theme',
      'artifact',
      /*
       * 定时任务（`@topos/plugin-automation`）。**`requires` 是空的，而这不是省事**：
       * 一条任务召唤了团队而团队被停用时，`run-wiring.ts` 的 `assertSummonCapable`
       * 会抛 `SUMMON_NEEDS_CAPABILITY`——失败是响的、一次运行一条、用户读得懂。
       * 写成 `requires: ['team']` 的后果反而是级联关闭：用户一关团队，**全部定时任务
       * 连同没召唤团队的那些一起停摆**。
       */
      'automation',
      'context',
      'genui',
      'image-generation',
      'image-understanding',
      'mcp',
      'memory',
      'skill',
      'subagent',
      'team',
      /*
       * 知识库（`@topos/plugin-wiki`）。**没有环境键、也不钉死**：它长在沙箱根下的
       * `wiki/`，关掉之后界面一点都不空——那几件工具只是从模型手里消失，用户自己
       * 照常拿编辑器读那棵目录树。与 `artifact` / `skill` 那种「关掉等于把一半界面
       * 变成空的」不是一回事。
       */
      'wiki',
      'work',
      'workflow',
    ]);
    expect(CAPABILITY_BLOCKS.map((one) => one.packageName)).toEqual(
      CAPABILITY_BLOCKS.map((one) => `@topos/plugin-${one.id}`),
    );
  });

  /**
   * **每一个 `envKey` 都必须出自 `HOST_ENV_KEYS`。**
   *
   * 这条抓的是一类真出现过的错：`HOST_ENV_KEYS` 里躺过一条 `team: 'TOPOS_TEAM'`，
   * 而 `TOPOS_TEAM` 在这个宿主里根本不是布尔开关——`session-team.ts` 把它当**团队名**
   * 读。照那张表去写「关掉团队」，写出来的是 `TOPOS_TEAM=0`，于是宿主去找一个名叫
   * `0` 的团队并抛 `TEAM_NOT_FOUND`。把两张表绑在一起，随手在这里编一个环境键
   * 就编不出来了。
   */
  it('宿主完整透传插件声明的环境键，不维护第二张闭集表', () => {
    const known = new Set(
      registrar.capabilities.flatMap((owned) =>
        owned.contribution.envKey ? [owned.contribution.envKey] : [],
      ),
    );
    const declared = CAPABILITY_BLOCKS.flatMap((one) =>
      one.envKey === undefined ? [] : [one.envKey],
    );

    expect(declared.filter((key) => !known.has(key))).toEqual([]);
    // 反过来也要有内容：闭集塌成空表时上面那条会恒真。
    expect(declared.length).toBeGreaterThan(0);
  });

  /**
   * 级联是**一趟**算完的（声明序 = 拓扑序）。这条守的是"加一块新的时随手写在最后"
   * 那种改法：依赖排在自己后面时，那一趟会读到一个还没算出来的值。
   */
  it('声明顺序就是拓扑序：一个块依赖的那些都排在它前面', () => {
    const seen = new Set<string>();
    for (const block of CAPABILITY_BLOCKS) {
      for (const need of block.requires) {
        expect(seen.has(need)).toBe(true);
      }
      seen.add(block.id);
    }
  });
});

describe('能力块的开关解析', () => {
  it('什么都没拨时十五块全开——升级不该让任何一块凭空消失', () => {
    expect(
      [
        ...capabilityEnabledSet({ env: {}, disabled: new Set(), plugins: registrar.capabilities }),
      ].sort(),
    ).toEqual(CAPABILITY_BLOCKS.map((one) => one.id).sort());
  });

  /**
   * **裁决四**：`work` 是 `subagent` / `team` / `workflow` 的账本与执行体注册表所在，
   * 关掉它而留着那三块，得到的是一棵判不出归属的树与一批发不出 `work.delta` 的写入
   * ——「不响」的那类失败。因此依赖关系在这里表达一次，用户点不出那个组合。
   */
  it('关掉工作项，依赖它的三块跟着关，且各自说得出是被谁带着关的', () => {
    const states = resolve(['work']);

    expect(stateOf(states, 'work').enabled).toBe(false);
    for (const id of ['subagent', 'team', 'workflow']) {
      expect(stateOf(states, id).enabled).toBe(false);
      expect(stateOf(states, id).blockedBy).toBe('work');
    }
    // 只依赖 core 的那几块不跟着走——它们与工作项没有任何关系。
    expect(stateOf(states, 'memory').enabled).toBe(true);
    expect(stateOf(states, 'context').enabled).toBe(true);
  });

  it('被带着关的那些自己那一档仍是开的：地基回来它们就回来', () => {
    expect(stateOf(resolve(['work']), 'team').selfEnabled).toBe(true);
    expect(stateOf(resolve(['work', 'team']), 'team').selfEnabled).toBe(false);
  });

  /**
   * 环境变量是**部署方**的决定，界面是**用户此刻**的决定。两者撞车时以部署方为准，
   * 且界面必须说出"这一档被锁住了"——否则用户点一下、什么都没发生、也没人告诉他为什么。
   */
  it('环境变量显式拨过即锁死，盘上的偏好压不过它', () => {
    const off = stateOf(resolve([], { TOPOS_SUBAGENT: '0' }), 'subagent');
    expect(off.enabled).toBe(false);
    expect(off.lockedBy).toBe('TOPOS_SUBAGENT');

    const on = stateOf(resolve(['subagent'], { TOPOS_SUBAGENT: '1' }), 'subagent');
    expect(on.enabled).toBe(true);
    expect(on.lockedBy).toBe('TOPOS_SUBAGENT');
  });

  it('没拨过环境变量的那一档不算锁死——缺省不是一次部署决定', () => {
    expect(stateOf(resolve(), 'subagent').lockedBy).toBeUndefined();
  });

  /**
   * **裁决四的另一半**：有四块根本不给开关。理由不是"不好实现"，是这个宿主的
   * 界面本身建立在它们上面（资料库面板、技能页、`library.*` / `skill.*` 那几条 RPC），
   * 关掉之后界面不报错、只是变空——同样是「不响」。
   */
  it('四块钉死：盘上写了停用也停不掉，且各自给得出为什么', () => {
    const states = resolve(['memory', 'artifact', 'skill', 'context']);

    for (const id of ['memory', 'artifact', 'skill', 'context']) {
      expect(stateOf(states, id).enabled).toBe(true);
      expect(stateOf(states, id).pinned).not.toBe(undefined);
    }
    expect(
      CAPABILITY_BLOCKS.filter((one) => one.pinned !== undefined)
        .map((one) => one.id)
        .sort(),
    ).toEqual(['artifact', 'context', 'memory', 'skill']);
  });

  /**
   * **定时任务这一块必须关得掉，而且关掉的是它自己一块。**
   *
   * 两条断言各挡一种写法：
   *
   *  1. 给它 `pinned`——`selfEnabledOf` 里 `pinned !== undefined` 直接 `return true`，
   *     用户偏好那一份根本不看，界面上连开关都不画。那与「能力块化、界面上关得掉」
   *     正好相反。
   *  2. 给它 `requires: ['team']`——`requires` 的语义是**级联关闭**。用户关掉团队，
   *     全部定时任务连同没召唤过团队的那些一起停摆，而界面上只会说一句"被团队带着
   *     关了"。真正该响的那一处已经有人守着：一条任务召唤了被停用的团队时，
   *     `assertSummonCapable` 抛 `SUMMON_NEEDS_CAPABILITY`——一次运行一条，用户读得懂。
   */
  it('定时任务关得掉，且不被别的块带着关', () => {
    expect(stateOf(resolve(['automation']), 'automation').enabled).toBe(false);
    expect(stateOf(resolve(['automation']), 'automation').pinned).toBeUndefined();

    for (const id of ['team', 'work', 'subagent', 'workflow']) {
      expect(stateOf(resolve([id]), 'automation').enabled).toBe(true);
    }
    expect(stateOf(resolve(['team']), 'automation').blockedBy).toBeUndefined();
  });
});

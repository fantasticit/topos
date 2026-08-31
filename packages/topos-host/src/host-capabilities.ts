import { orderPluginCapabilities } from '@topos/core';
import type { ModelBindingSlot, OwnedPluginContribution, PluginCapability } from '@topos/core';

/** 能力的部署键、依赖与模型要求由插件声明，宿主只解释开关优先级。 */
export interface CapabilityBlock {
  readonly id: string;
  readonly label?: string;
  readonly description?: string;
  readonly packageName: string;
  /** 部署方的那一档。**没有环境键就是只由用户偏好决定**。 */
  readonly envKey?: string | undefined;
  /** 运行时依赖，且**必须排在自己前面**（声明序即拓扑序，解析只走一趟）。 */
  readonly requires: readonly string[];
  /** 停不了的理由。**有值即界面不给开关**，理由要摆给用户看。 */
  readonly pinned?: string | undefined;
  /**
   * **这一块要用哪几个模型**，由提供它的那个插件包声明（`models: [XXX_MODEL_SLOT]`）。
   *
   * 引插件导出的那个常量，**不许抄字面量**：抄错一个字的后果是用户在界面上把模型
   * 指派给了甲，而装配去读乙——能力页显示「已配置」，工具却始终不在模型手里。
   *
   * 有槽而槽没绑时，`capabilityStatesOf` 自动生成那句「拨到开了，为什么还是没生效」
   * （从前那是每块能力手写的一个 `needsConfig` 字符串）。于是再加一块要模型的能力，
   * 这句话自动就有了，而不是等着谁想起来写。
   */
  readonly models?: readonly ModelBindingSlot[] | undefined;
}

export function capabilityEnabled(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): boolean {
  const raw = env[key];
  if (raw === undefined) {
    return true;
  }
  return !isOff(raw);
}

/*
 * **这里从前还有一个 `capabilityOptedIn`（不拨即关）。**
 *
 * 它只有一个调用者——自动压缩——而那一档已经改成自主侦测。留着一个零调用者的
 * "缺省关"辅助函数，等于给下一个开关备好了一条错误的默认极性：这个宿主上
 * "缺省关、靠环境变量打开"就是"永远关着"，因为用户不设环境变量。
 */

function isOff(raw: string): boolean {
  const normalized = raw.trim().toLowerCase();
  return normalized === '0' || normalized === 'false' || normalized === 'off' || normalized === '';
}

/** 一个能力块这一轮的处境。**每一档都说得出理由**，不留"就是没装上"。 */
export interface CapabilityState {
  readonly id: string;
  readonly label?: string;
  readonly description?: string;
  readonly packageName: string;
  /** 级联之后的最终结论：这一轮到底装不装。 */
  readonly enabled: boolean;
  /** 它自己那一档。与 `enabled` 不同时说明是被地基带着关的。 */
  readonly selfEnabled: boolean;
  readonly requires: readonly string[];
  readonly pinned?: string | undefined;
  /** 被哪个环境变量锁死。有值即界面不该给开关——那是部署方的决定。 */
  readonly lockedBy?: string | undefined;
  /** 被哪一块带着关了。有值即"它自己是开的，地基关着"。 */
  readonly blockedBy?: string | undefined;
  /**
   * **开着，但还差一件配置**，因此工具仍然不在模型手里。有值即把这句话摆给用户看。
   *
   * 与 `pinned` / `lockedBy` / `blockedBy` 的分工：那三个回答"这一格为什么拨不动 /
   * 为什么是关的"，这一个回答"拨到开了，为什么还是没生效"。
   */
  readonly needsConfig?: string | undefined;
  /**
   * 这一块要的模型，**以及它现在指到哪个档案**。界面据它在能力卡片上摆下拉。
   *
   * 有槽的块才有这个字段。`profileId` 为 `null` 即还没指派——那正是上面那句
   * `needsConfig` 的来源。
   */
  readonly models?: readonly CapabilityModelBinding[] | undefined;
}

/** 一格模型槽在这一刻的处境：**要什么** + **现在指到哪**。 */
export interface CapabilityModelBinding extends ModelBindingSlot {
  /** 当前指派的档案 id。`null` = 还没指派。 */
  readonly profileId: string | null;
}

export interface CapabilityResolution {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 用户在界面上停用过的那些（落盘在 `capability-state.ts`）。 */
  readonly disabled: ReadonlySet<string>;
  readonly plugins?: readonly OwnedPluginContribution<PluginCapability>[] | undefined;
  /**
   * **模型指派表**：绑定键 → 档案 id（`ModelProfileDoc.bindings` 原样）。
   *
   * **缺省当作"都没指派"**：调用方不给这份事实时，有模型槽的块会如实说"还差一件
   * 配置"。反过来（默认当作配好了）会让界面在真的没配时保持沉默，而那正是用户报的
   * 那个形态——能力看着开着，工具却不在。
   *
   * 这里收的是**一整张表**而不是「哪些块配好了」那种布尔集合：界面要在卡片上把
   * 当前选中的那个档案显示出来，一个布尔说不出「选的是哪一个」。
   */
  readonly modelBindings?: Readonly<Record<string, string>> | undefined;
}

/** 能力清单只来自统一注册表；包归属取 canonical owner。 */
export function capabilityBlocksOf(
  plugins: readonly OwnedPluginContribution<PluginCapability>[] = [],
): readonly CapabilityBlock[] {
  return orderPluginCapabilities<CapabilityBlock>([
    ...plugins.map((owned) => ({ ...owned.contribution, packageName: owned.pluginId })),
  ]);
}

/**
 * 这一块的模型槽现在各指到哪，以及**还差没差**。
 *
 * 「差」的判据是**任意一格没指派**：一块声明了两个模型的能力，只配了一个仍然跑不起来，
 * 而那时界面必须还在说"还差一件配置"——否则又回到"看着开着、工具却不在"。
 */
function modelStateOf(
  block: CapabilityBlock,
  bindings: Readonly<Record<string, string>>,
): { readonly models?: readonly CapabilityModelBinding[]; readonly missing: boolean } {
  if (block.models === undefined || block.models.length === 0) {
    return { missing: false };
  }
  const models = block.models.map((slot) => ({
    ...slot,
    profileId: bindings[slot.key] ?? null,
  }));
  return {
    models,
    missing: models.some((one) => one.optional !== true && one.profileId === null),
  };
}

/**
 * 「拨到开了，为什么还是没生效」那句话。
 *
 * **算出来而不是每块手写一个字符串**：手写的那种在加第三块能力时会被忘掉，而漏掉的
 * 现象是一行写着「已启用」的能力，模型手里却一件工具都没有，界面上一个字都不说。
 *
 * 三段齐全（`rules/user-facing-copy.md`）：发生了什么、为什么、下一步在界面上真实存在
 * 的哪个位置——那个位置就是用户此刻正看着的这张卡片。
 */
function needsConfigTextOf(models: readonly CapabilityModelBinding[]): string {
  const names = models
    .filter((one) => one.profileId === null)
    .map((one) => `「${one.label}」`)
    .join('、');
  return `尚未指定${names}，相应功能不会出现。请在本卡片中选择一个模型档案；若没有可选项，请先在「设置 → 模型」中添加。`;
}

/**
 * 这一轮每一块各是什么处境。**唯一的判定处**——`run-wiring.ts` 与控制面 RPC 都读它。
 *
 * 优先级：**钉死 > 环境变量 > 用户偏好 > 缺省开**。环境变量显式拨过即锁死，
 * 因为那是部署方的决定；没拨过时缺省不算一次决定，用户说了算。两者混同的形态是
 * 「界面上点了停用，重启回来又开着」，而没有任何地方说得出为什么。
 */
export function capabilityStatesOf(input: CapabilityResolution): readonly CapabilityState[] {
  const enabled = new Set<string>();
  const states: CapabilityState[] = [];
  for (const block of capabilityBlocksOf(input.plugins)) {
    const locked = block.envKey === undefined ? undefined : input.env[block.envKey];
    const selfEnabled = selfEnabledOf(block, locked !== undefined, input);
    const blockedBy = block.requires.find((need) => !enabled.has(need));
    const model = modelStateOf(block, input.modelBindings ?? {});
    const on = selfEnabled && blockedBy === undefined;
    if (on) {
      enabled.add(block.id);
    }
    states.push(
      Object.freeze({
        id: block.id,
        packageName: block.packageName,
        ...(block.label === undefined ? {} : { label: block.label }),
        ...(block.description === undefined ? {} : { description: block.description }),
        enabled: on,
        selfEnabled,
        requires: block.requires,
        ...(block.pinned === undefined ? {} : { pinned: block.pinned }),
        ...(locked === undefined || block.envKey === undefined ? {} : { lockedBy: block.envKey }),
        ...(blockedBy === undefined || !selfEnabled ? {} : { blockedBy }),
        /*
         * 模型槽**不论开关都摆出来**：用户得先看得见「这一块要一个模型」才知道去配它，
         * 而卡片上的下拉正是配它的地方。关着的块照样配得了——下一轮打开就直接生效。
         */
        ...(model.models === undefined ? {} : { models: model.models }),
        /*
         * **那句话只在这一块开着的时候才说**。关着的时候"还差一件配置"是句废话——
         * 用户先要把它打开，而那句话会和 `pinned` / `blockedBy` 挤在同一行里互相矛盾。
         */
        ...(on && model.missing && model.models !== undefined
          ? { needsConfig: needsConfigTextOf(model.models) }
          : {}),
      }),
    );
  }
  return Object.freeze(states);
}

function selfEnabledOf(
  block: CapabilityBlock,
  envSet: boolean,
  input: CapabilityResolution,
): boolean {
  if (block.pinned !== undefined) {
    return true;
  }
  if (envSet && block.envKey !== undefined) {
    return capabilityEnabled(input.env, block.envKey);
  }
  return !input.disabled.has(block.id);
}

/** 这一轮真正装上的那些。装配点要的就是这个集合。 */
export function capabilityEnabledSet(input: CapabilityResolution): ReadonlySet<string> {
  return new Set(
    capabilityStatesOf(input)
      .filter((one) => one.enabled)
      .map((one) => one.id),
  );
}

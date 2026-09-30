import { type ModelBindingRequirements } from '@/platform/host/contracts/model-listings.js';

/*
 * **这里曾经有 `PluginRow`**：沙箱插件（一次工具调用起一个进程、清单声明权限、
 * `plugins/enabled.json` 白名单）在界面上的那一行。整条机制已经退役——「只有一种
 * 插件：内核级、与 core 同进程同信任级」那条裁决之后，它描述的是一个不存在的差别。
 * 运行时装进来的那些现在走 `KernelPluginListing`（授信门禁那一条）。
 */

/**
 * 一个**能力块**（九个 `@topos/plugin-*`）。与运行时装进来的内核级插件
 * （`KernelPluginListing`）是两种东西，因此是两个类型：能力块编译期链接、缺省全开，
 * 「停用」的意思是**下次运行不装**且随时拨得回来。
 */
export interface CapabilityRow {
  readonly id: string;
  readonly packageName: string;
  /** 插件清单拥有的展示身份；App 不按插件 id 维护副本。 */
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly icon?: CapabilityIcon | undefined;
  readonly activation?: 'immediate' | 'next-run' | undefined;
  readonly activationDescription?: string | undefined;
  /** 级联之后的结论：下一轮到底装不装。 */
  readonly enabled: boolean;
  /** 它自己那一档。与 `enabled` 不同时说明是被地基带着关的。 */
  readonly selfEnabled: boolean;
  /** 停不了的理由。有值即不给开关——那不是"暂时不支持"，是这个宿主的形态。 */
  readonly pinned?: string | undefined;
  /** 被哪个环境变量锁死。有值即界面改不动——那是部署方的决定。 */
  readonly lockedBy?: string | undefined;
  /** 被哪一块带着关了。 */
  readonly blockedBy?: string | undefined;
  /**
   * **开着，但还差一件配置**，因此工具仍然不在模型手里。有值即把这句话摆出来。
   *
   * 与上面三条的分工：那三条回答"这一格为什么拨不动 / 为什么是关的"，这一条回答
   * "拨到开了，为什么还是没生效"。**这句话就是那两个开关分得开的全部理由**：
   * 少了它，插件页上一行写着"已启用"的能力，模型手里却一件工具都没有。
   */
  readonly needsConfig?: string | undefined;
  /**
   * 这一块要用哪几个模型，以及**现在各指到哪个档案**。
   *
   * 有它即在卡片上摆一个下拉——「插件要用的模型，配置跟着插件走」的落点就是这里。
   * 从前这条指派在「设置 → 模型」那一屏上（每张档案卡两个图标），于是用户要在两个
   * 页面之间来回：能力的开关在这边，能力用哪个模型在那边。
   */
  readonly models?: readonly CapabilityModelBinding[] | undefined;
}

export interface CapabilityIcon {
  readonly kind: string;
  readonly name?: string | undefined;
  readonly path?: string | undefined;
}

/** 一格模型槽：**要什么**（`label` / `hint`）+ **现在指到哪**（`profileId`）。 */
export interface CapabilityModelBinding {
  readonly key: string;
  readonly label: string;
  readonly hint?: string | undefined;
  readonly requirements: ModelBindingRequirements;
  /** 当前指派的档案 id。`null` = 还没指派。 */
  readonly profileId: string | null;
}

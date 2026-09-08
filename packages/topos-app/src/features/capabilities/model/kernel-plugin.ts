/**
 * 结构化那两档里的一项：一个名字，加上**它插在哪**。
 *
 * `order` 可缺席，但**名字绝不许因此丢掉**：读不出座次时这一项照样上卡片，只是不带
 * 位置那句话。反过来（整项丢掉）就是本轮修的那个缺陷——一个真的注册了拦截器的插件，
 * 卡片上写着「（无）」。少一句位置是"说得不够全"，少一整项是**一句主动的假话**。
 */
export interface KernelPluginRegisterItem {
  readonly id: string;
  /** 相对位置（core 的 `prompt/section.ts` order）。**读不出来就不摆位置那句话。** */
  readonly order?: number | undefined;
}

/**
 * 它声明要注册什么。**每一类分开一张表**：接管一个已有名字与加一个新工具差着量级。
 *
 * **八档，两种形状**，与 core 的 `KERNEL_REGISTER_KEYS` / `KernelPluginRegistrations`
 * 逐档同构：六档纯名字，`interceptors` 与 `prompts` 两档带座次。
 *
 * 最该被念出来的是后面这四档：
 *
 * - `ui` 决定这个包的 `ui/index.js` 发不发得出去，而那段 JS 与本应用**同 realm、
 *   同权限**（`plugin-surface.ts` 文件头讲的就是这件事）。宿主侧那道闸的判据就是
 *   这一栏声明过没有；卡片上不念它，用户点头时**不知道自己批准了什么**。
 * - `experts` 决定模型手上多出哪几个派得动的人，而专家自带 `tools` 与沙箱模式。
 * - `prompts` 里的每一节**每一次模型请求都在里面**，比加一件工具危险得多。
 * - `interceptors` 里的每一个**改写每一条进模型的消息**，而且注入不写日志。
 *
 * 这张表与 core 的 `KERNEL_REGISTER_KEYS` 必须同全集。那句话此前是**假的**——
 * 那个常量当时没转出来，跨包拿不到，一条对账用例都不存在，于是 core 扩到七档之后
 * 这里停在五档整整一轮：`prompts` 与 `commands` 两档在卡片上一行都不出现，
 * 而 `interceptors` 被下面那个 `names()` 的 `typeof === 'string'` 整档滤空，
 * 渲染成「拦截点：（无）」。现在它是真的：`test/kernel-plugin-registers-parity.test.ts`
 * 直接 import core 那个常量来数。
 */
export interface KernelPluginRegisters {
  readonly tools: readonly string[];
  readonly events: readonly string[];
  readonly interceptors: readonly KernelPluginRegisterItem[];
  readonly experts: readonly string[];
  readonly ui: readonly string[];
  readonly prompts: readonly KernelPluginRegisterItem[];
  readonly commands: readonly string[];
  readonly connectors: readonly string[];
  readonly mcpConnectors?: readonly string[];
}

export interface KernelPluginRow {
  readonly id: string;
  /** 来源目录：它到底是磁盘上的哪一个。 */
  readonly root: string;
  /** 内容摘要。**批准时原样送回宿主**，由它与磁盘上重算的对一遍。 */
  readonly digest: string;
  readonly registers: KernelPluginRegisters;
  /** `unknown` 第一次见 · `changed` 内容变了 · `trusted` 批过且没变。 */
  readonly state: 'unknown' | 'changed' | 'trusted';
  /** 内容变了时上次批的是哪一份。 */
  readonly approvedDigest?: string | undefined;
  /** 这个进程里已经装起来了没有。**与"批过"是两回事**。 */
  readonly loaded: boolean;
}

/** 连清单都没读出来的一个。**列出来**：看不见就修不动。 */
export interface KernelPluginRejection {
  readonly id: string;
  readonly root: string;
  readonly error: string;
}

export interface KernelPluginListing {
  readonly plugins: readonly KernelPluginRow[];
  readonly rejected: readonly KernelPluginRejection[];
}

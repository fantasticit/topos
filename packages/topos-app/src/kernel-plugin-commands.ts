/**
 * **内核级插件**在界面这一侧的取数与回送。
 *
 * 与 `plugin-commands.ts` 管的那些是两种东西，因此是两个模块：那些跑在**独立
 * 进程**里、按能力声明关着跑，「启用」是开一个开关；这些**与 core 同进程、同权限、
 * 不受沙箱限制**——`import` 进去的那一刻它就能读到这台机器上的凭证、也能改运行时
 * 本身。它唯一的闸是用户的一次点头，而点头的前提是他看到的都是机器事实。
 *
 * 因此这一层刻意**不认识 `description`**：清单里根本没有那个字段（core 的裁决），
 * 而这道闸防的正是一个被模型写进 `plugins/` 的包。让被审查的一方在卡片上自我
 * 介绍，等于把说服用户的措辞交给它。
 */
import type { HostBridge } from './host-bridge.js';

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
 * **七档，两种形状**，与 core 的 `KERNEL_REGISTER_KEYS` / `KernelPluginRegistrations`
 * 逐档同构：五档纯名字，`interceptors` 与 `prompts` 两档带座次。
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
  readonly capabilities?: readonly string[] | undefined;
  readonly control?: readonly string[] | undefined;
  readonly cli?: readonly string[] | undefined;
  readonly lifecycle?: readonly string[] | undefined;
  readonly diagnostics?: readonly string[] | undefined;
  readonly services?: readonly string[] | undefined;
  readonly runtime?: readonly string[] | undefined;
  readonly presentations?: readonly string[] | undefined;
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
  readonly restartRequired?: boolean;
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

const EMPTY: KernelPluginListing = { plugins: [], rejected: [] };

/**
 * 待批列表。**这条方法一行插件代码都不执行**——发现、算摘要、查账本三件事
 * 都不需要 `import`，而"确认在 import 之前"这句话的全部对象就是它。
 *
 * **老宿主不认这条方法时给空表**：多问一句不该让整张插件页塌掉。代价是那一组
 * 不出现，而那台宿主上本来也没有这条路。
 */
export async function loadKernelPlugins(bridge: HostBridge): Promise<KernelPluginListing> {
  return kernelListingOf(await bridge.call('plugin.kernel.list').catch(() => undefined));
}

/**
 * 用户点了头。**摘要一起送回去**：宿主拿它与这一刻磁盘上重算的对一遍，对不上
 * 就当场拒绝——他批的是卡片上那一份内容，不是那个名字。
 *
 * **失败一律往上抛**：宿主那句话是专门写给用户看的（「内容已经不是你看到的那一
 * 份了」），再包一层通用话等于把它唯一有用的部分丢掉。
 */
export async function approveKernelPlugin(
  bridge: HostBridge,
  id: string,
  digest: string,
): Promise<{
  readonly loaded: boolean;
  readonly reason?: string | undefined;
  readonly restartRequired?: boolean;
}> {
  const raw = await bridge.call('plugin.kernel.approve', { id, digest });
  const body = (typeof raw === 'object' && raw !== null ? raw : {}) as {
    loaded?: unknown;
    reason?: unknown;
    restartRequired?: unknown;
  };
  return {
    loaded: body.loaded === true,
    ...(body.restartRequired === true ? { restartRequired: true } : {}),
    ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
  };
}

/** 一次停用的结局。**`restartRequired` 是这条路上唯一诚实的那一半**，见下。 */
export interface KernelPluginRevocation {
  /** 停用那一刻它真的装在进程里吗。 */
  readonly wasLoaded: boolean;
  /**
   * 还需要重启才彻底清除吗。
   *
   * 撤销之后模型下一轮就见不到这个包的工具与专家了，但它**已经 import 的代码在本
   * 进程里拿不出来**（ESM 模块表按 URL 缓存），它的提示词节对已经打开的工作区也
   * 不会消失。界面要靠这一条决定说哪句话——一个说着"已彻底移除"的界面，比不给
   * 这个按钮更糟。
   */
  readonly restartRequired: boolean;
}

/** 删除整个插件包的结局。 */
export type KernelPluginRemoval = KernelPluginRevocation;

export async function removeKernelPlugin(
  bridge: HostBridge,
  id: string,
): Promise<KernelPluginRemoval> {
  const raw = await bridge.call('plugin.kernel.remove', { id });
  const body = (typeof raw === 'object' && raw !== null ? raw : {}) as {
    wasLoaded?: unknown;
    restartRequired?: unknown;
  };
  return { wasLoaded: body.wasLoaded === true, restartRequired: body.restartRequired === true };
}

/**
 * 把一次点头**收回去**。
 *
 * **只交插件标识，不交摘要**，与批准刻意不同：批准针对的是用户看着卡片点头的那一份
 * 内容，而停用针对的是这个包——他要收回的是"这个东西能在我的运行时里跑"这件事。
 * 要求摘要一致的话，一个刚被改过内容的包反而撤不掉，而那正是最该撤的情形。
 *
 * **失败一律往上抛**：老宿主不认这条方法时，一个"点了没反应也没报错"的按钮会让
 * 用户以为插件已经停用了——对一个与运行时同权限的包来说，这个误解的代价比一条
 * 错误消息大得多。
 */
export async function revokeKernelPlugin(
  bridge: HostBridge,
  id: string,
): Promise<KernelPluginRevocation> {
  const raw = await bridge.call('plugin.kernel.revoke', { id });
  const body = (typeof raw === 'object' && raw !== null ? raw : {}) as {
    wasLoaded?: unknown;
    restartRequired?: unknown;
  };
  return { wasLoaded: body.wasLoaded === true, restartRequired: body.restartRequired === true };
}

const STATES = ['unknown', 'changed', 'trusted'] as const;

export function kernelListingOf(value: unknown): KernelPluginListing {
  if (typeof value !== 'object' || value === null) {
    return EMPTY;
  }
  const body = value as { plugins?: unknown; rejected?: unknown };
  return {
    plugins: (Array.isArray(body.plugins) ? body.plugins : []).flatMap(rowOf),
    rejected: (Array.isArray(body.rejected) ? body.rejected : []).flatMap(rejectionOf),
  };
}

/**
 * 一行。**缺 id、缺摘要、状态词不认识的整条丢掉。**
 *
 * 不是洁癖：摘要是批准时要原样送回去的那一份，没有它就没有可批准的对象——
 * 补一个空串的下场是用户点了头，而宿主拿着一个对不上的摘要把它拒了，
 * 界面上却什么都不说。状态词同理：认不出就不该猜成"第一次见"。
 */
function rowOf(value: unknown): KernelPluginRow[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const one = value as Record<string, unknown>;
  const state = STATES.find((known) => known === one.state);
  if (typeof one.id !== 'string' || typeof one.digest !== 'string' || state === undefined) {
    return [];
  }
  return [
    {
      id: one.id,
      root: typeof one.root === 'string' ? one.root : '',
      digest: one.digest,
      registers: registersOf(one.registers),
      state,
      ...(typeof one.approvedDigest === 'string' ? { approvedDigest: one.approvedDigest } : {}),
      loaded: one.loaded === true,
      ...(one.restartRequired === true ? { restartRequired: true } : {}),
    },
  ];
}

function rejectionOf(value: unknown): KernelPluginRejection[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }
  const one = value as Record<string, unknown>;
  if (typeof one.id !== 'string') {
    return [];
  }
  return [
    {
      id: one.id,
      root: typeof one.root === 'string' ? one.root : '',
      error: typeof one.error === 'string' ? one.error : '',
    },
  ];
}

/**
 * 每一张注册表。**读不出来就是空表，不是"这一项不显示"**：卡片上每一行都必须在，
 * 少一行用户会以为它不注册那一类东西——而事实是我们没读出来。
 */
function registersOf(value: unknown): KernelPluginRegisters {
  const one = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return {
    tools: names(one.tools),
    events: names(one.events),
    interceptors: items(one.interceptors),
    experts: names(one.experts),
    ui: names(one.ui),
    prompts: items(one.prompts),
    commands: names(one.commands),
    capabilities: names(one.capabilities),
    control: names(one.control),
    cli: names(one.cli),
    lifecycle: names(one.lifecycle),
    diagnostics: names(one.diagnostics),
    services: names(one.services),
    runtime: names(one.runtime),
    presentations: names(one.presentations),
  };
}

function names(value: unknown): readonly string[] {
  return (Array.isArray(value) ? value : []).filter(
    (one): one is string => typeof one === 'string',
  );
}

/**
 * 结构化那两档。**先要名字，座次是加分项。**
 *
 * 这里曾经用的是 `names()`——它 `typeof one === 'string'` 过滤，而这两档的每一项都是
 * 对象，于是整档被滤空，卡片上渲染成「（无）」。那不是"没显示"，是一句**主动的假话**：
 * 用户读到的是"这个插件不改写进模型的消息"，而它恰恰在改写每一条。
 *
 * 因此这一段的判据只有一条：**只要读得出名字，这一项就上卡片。**
 */
function items(value: unknown): readonly KernelPluginRegisterItem[] {
  return (Array.isArray(value) ? value : []).flatMap((one): KernelPluginRegisterItem[] => {
    if (typeof one === 'string') {
      // 老宿主（或纯名字数组）也认：名字念得出来，只是没有座次可念。
      return one === '' ? [] : [{ id: one }];
    }
    if (typeof one !== 'object' || one === null) {
      return [];
    }
    const row = one as { id?: unknown; order?: unknown };
    if (typeof row.id !== 'string' || row.id === '') {
      return [];
    }
    return [typeof row.order === 'number' ? { id: row.id, order: row.order } : { id: row.id }];
  });
}

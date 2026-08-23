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
 * 它声明要注册什么。**每一类分开一张表**：接管一个已有名字与加一个新工具差着量级。
 *
 * **`experts` 与 `ui` 是后加的两档，而它们恰恰是最该被念出来的两档**：
 *
 * - `ui` 决定这个包的 `ui/index.js` 发不发得出去，而那段 JS 与本应用**同 realm、
 *   同权限**（`plugin-surface.ts` 文件头讲的就是这件事）。宿主侧那道闸的判据就是
 *   这一栏声明过没有；卡片上不念它，用户点头时**不知道自己批准了什么**。
 * - `experts` 决定模型手上多出哪几个派得动的人，而专家自带 `tools` 与沙箱模式。
 *
 * 这张表与宿主的 `KERNEL_REGISTER_KEYS` 必须同全集，有一条对账用例守着。
 */
export interface KernelPluginRegisters {
  readonly tools: readonly string[];
  readonly events: readonly string[];
  readonly interceptors: readonly string[];
  readonly experts: readonly string[];
  readonly ui: readonly string[];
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
): Promise<{ readonly loaded: boolean; readonly reason?: string | undefined }> {
  const raw = await bridge.call('plugin.kernel.approve', { id, digest });
  const body = (typeof raw === 'object' && raw !== null ? raw : {}) as {
    loaded?: unknown;
    reason?: unknown;
  };
  return {
    loaded: body.loaded === true,
    ...(typeof body.reason === 'string' ? { reason: body.reason } : {}),
  };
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
    interceptors: names(one.interceptors),
    experts: names(one.experts),
    ui: names(one.ui),
  };
}

function names(value: unknown): readonly string[] {
  return (Array.isArray(value) ? value : []).filter(
    (one): one is string => typeof one === 'string',
  );
}

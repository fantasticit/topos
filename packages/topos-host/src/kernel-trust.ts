/**
 * **桌面上那一屏的授信门禁**（D7 在桌面宿主这一侧的落点）。
 *
 * ## 三条时序裁决，逐条给理由
 *
 * ### 1 · 宿主启动期不加载、不阻塞、也不问
 *
 * sidecar 起来那一刻**一个客户端都还没连上**：壳刚 spawn 完这个进程，webview 甚至
 * 还没开始加载。此刻"谁来点这个头"这个问题没有答案，而没有答案时唯一正确的处置
 * 是**拒绝**（core 那条裁决：没有人可问，就没有人点过头）。
 *
 * 「先不加载、阻塞等第一个客户端连上再问」被否掉，两条理由各自单独就足够：
 * 壳在等 `sidecarHello` 那一行拿端口，阻塞在它前面等于把启动挂在一个**可能永远
 * 不发生**的事件上（用户没开窗、壳崩了、命令行起的 headless sidecar）；而即使
 * 客户端连上了，那一刻用户也没在看插件页——一个在错误时刻弹出来的安全问题，
 * 得到的一定是敷衍的答案。
 *
 * 于是加载仍然是惰性的（`kernel-plugins.ts` 挂在第一次装配运行上）：账本里已经
 * 有的会被接上，没批过的照旧留在原地等人去批。
 *
 * ### 2 · 这一屏在**插件页的待批列表**里，不是启动闪屏、不是设置页深处
 *
 * - 不是启动闪屏：那一刻没有客户端在看，且启动期弹窗的正确答案永远是"先过去"。
 * - 不是设置页深处：授信是一次带后果的动作，它得和"这台机器上装着哪些插件"
 *   摆在同一屏——用户要判断的正是"这一堆里哪个是我放进去的"。
 * - 插件页的列表由 {@link listKernelPlugins} **当场算出来**（读目录 + 算摘要 +
 *   查账本），**一行插件代码都不执行**。发现与 `import` 是两件事，这正是门禁
 *   存在的前提：`import()` 会跑插件的顶层代码，"先列出来再问要不要跑"若要靠
 *   加载来实现，那句话在物理上就成了"跑完了再问"。
 *
 * ### 3 · 注入的确认通道是「**兑现一次已经点过的头**」，不是「等一个人」
 *
 * {@link confirmKernelPlugin} 从不发起提问，它只查一张表：用户刚刚在插件页上批的
 * 是哪个 id、哪一份摘要。表里没有就返回 `false`。这样一次运行的工具清单永远不会
 * 悬在一个可能没人在看的窗口上；而**授信是持久的**（落账本），因此"这次不装、
 * 批完再装"没有丢掉任何东西——批准之后 {@link approveKernelPlugin} 当场再装一轮。
 *
 * ## 它刻意不是 agent 的 `ask`
 *
 * 两条理由各自单独就足够（全文在 core 的 `PluginTrustPrompt` 上）：时序上那条通道
 * 要等一次运行的应答通道建起来才存在，而插件加载必须在造 agent 之前；更根本的是
 * 这道闸防的正是"模型给自己装了个插件"，让被防的一方参与自己的准入流程，等于把
 * 审批器交给申请人。所以它走的是控制面自己的两条方法，与会话事件毫无关系
 * （加载发生在任何会话建立之前，那时也根本没有会话日志可写——留痕走 `onNotice`）。
 *
 * ## 摘要要对上两次
 *
 * 客户端批的是**卡片上那一份内容**，不是那个名字。因此摘要在两处各核一次：
 * {@link approveKernelPlugin} 把客户端递来的摘要与**这一刻磁盘上重算的**对一遍
 * （用户看卡片的这段时间里目录被改过就当场拒绝），加载器算出摘要之后
 * {@link confirmKernelPlugin} 再对一遍。两次之间目录仍可能被改，第二次才是真正
 * 贴着 `import` 的那一道。
 *
 * ## 账本不在这里写
 *
 * 落账本的是 core 的加载器（`plugin/loader.ts` 的 `gate`），落点判定复用
 * `runtimeCriticalReason`（`plugin/trust.ts`）。这一层一个字节都不往
 * `<home>/users/plugin-trust.json` 里写——**与命令行共用的就是那一份**，
 * 两个写入点必然漂移。
 */
import {
  revokeKernelPluginTrust,
  surveyKernelPlugins,
  type KernelPluginRegistrations,
  type PluginTrustRequest,
} from '@topos/core';

import { HostError } from './errors.js';
import { BRAND_NAME } from './brand.js';
import type { ToposHost } from './host.js';
import {
  loadedKernelPluginsOf,
  kernelPluginRestartRequired,
  reloadKernelPlugins,
  revokeKernelPluginContributions,
} from './kernel-plugins.js';
import { removeManagedDirectory } from './managed-directory.js';
import { BUILTIN_PLUGIN_MODULES } from '@topos/builtin-plugins';

/**
 * 用户刚在插件页上点过、**还没被兑现**的那一次许可：id → 他批的那份摘要。
 *
 * 按宿主实例存，且**一次性**：兑现即删。留着的话它就成了一个常驻的免确认区——
 * 一次点头此后一直有效，而"这次批的是这一份内容"当场不成立。
 */
const staged = new WeakMap<ToposHost, Map<string, string>>();

function stagedOf(host: ToposHost): Map<string, string> {
  const found = staged.get(host);
  if (found !== undefined) {
    return found;
  }
  const fresh = new Map<string, string>();
  staged.set(host, fresh);
  return fresh;
}

/**
 * 桌面这条确认通道。**`main.ts` 注入给 `HostOptions.pluginTrust` 的就是它。**
 *
 * 它不提问：提问那一步已经在插件页上发生过了。这里只回答一句「用户刚刚批的
 * 正是这一个 id 的这一份内容吗」，没有对应的一次许可就是 `false`——**拒绝是默认**，
 * 而"没有确认通道"与"没人点过头"在这里得到的处置完全相同。
 */
export async function confirmKernelPlugin(
  host: ToposHost,
  request: PluginTrustRequest,
): Promise<boolean> {
  const table = stagedOf(host);
  const approved = table.get(request.id);
  if (approved === undefined) {
    return false;
  }
  // **一次性**：取出即作废，无论对不对得上。
  table.delete(request.id);
  return approved === request.digest;
}

/** 待批列表里的一条。**每一项都是机器事实**，理由见文件头与 core 的清单裁决。 */
export interface KernelPluginRow {
  readonly id: string;
  /** 来源目录：它到底是磁盘上的哪一个。 */
  readonly root: string;
  readonly digest: string;
  /** 它声明要注册什么。**用户看不到这个，确认就是走过场。** */
  readonly registers: KernelPluginRegistrations;
  /** `unknown` 第一次见 · `changed` 内容变了 · `trusted` 批过且没变。 */
  readonly state: 'unknown' | 'changed' | 'trusted';
  /** 内容变了时上次批的是哪一份。 */
  readonly approvedDigest?: string | undefined;
  /** 这个进程里已经 import 起来了没有。**与"批过"是两回事**。 */
  readonly loaded: boolean;
  readonly restartRequired?: boolean;
}

export interface KernelPluginListing {
  readonly plugins: readonly KernelPluginRow[];
  /** 连清单都没读出来的那些。**列出来**：看不见就修不动。 */
  readonly rejected: readonly {
    readonly id: string;
    readonly root: string;
    readonly error: string;
  }[];
}

/**
 * 插件页要的那份列表。**不执行任何插件代码。**
 *
 * 账本坏了这里会抛，界面据此说得出"账本坏了"——退化成一屏"全都没批过"正是
 * 攻击者想要的中间态（先把账本弄坏，再赌用户挨个点同意）。
 */
export async function listKernelPlugins(host: ToposHost): Promise<KernelPluginListing> {
  const survey = await surveyKernelPlugins({ layout: host.process.layout });
  const loaded = loadedKernelPluginsOf(host);
  return {
    plugins: survey.entries.map((entry) => ({
      id: entry.id,
      root: entry.root,
      digest: entry.digest,
      registers: entry.registers,
      state: entry.verdict.kind,
      ...(entry.verdict.kind === 'changed' ? { approvedDigest: entry.verdict.approvedDigest } : {}),
      loaded: loaded.has(entry.id),
      ...(kernelPluginRestartRequired(host, entry.id) && entry.verdict.kind === 'trusted'
        ? { restartRequired: true }
        : {}),
    })),
    rejected: survey.rejected.map((one) => ({ id: one.id, root: one.root, error: one.reason })),
  };
}

/**
 * 一次停用的结局。
 *
 * `restartRequired` 不是一个装饰性的布尔：它是这条路上**唯一诚实的那一半**。
 * 撤销之后模型下一轮就见不到这个包的工具与专家了，但它已经被 import 的代码在本
 * 进程里拿不出来（ESM 模块表按 URL 缓存），它的提示词节对已经打开的工作区也不会
 * 消失（`openWorkspaceContext` 那一刻定死）。这两样只有重启才清得掉，而界面必须
 * 据实说出来——一个说着"已彻底移除"的界面，比不给这个按钮更糟。
 */
export interface KernelPluginRevocation {
  readonly id: string;
  /** 本进程里当时真的装着它吗。没装着的话，撤销就只是账本上的事。 */
  readonly wasLoaded: boolean;
  /** 还需要重启才能彻底清除吗。 */
  readonly restartRequired: boolean;
}

export interface KernelPluginRemoval extends KernelPluginRevocation {
  readonly removed: true;
}

/** 撤掉运行时贡献与授信，并从受管插件目录物理移除整个包。 */
export async function removeKernelPlugin(
  host: ToposHost,
  id: string,
): Promise<KernelPluginRemoval> {
  if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(id)) {
    throw new HostError(
      'INVALID_PLUGIN_OWNER',
      '插件标识不是有效的包名。请从已安装插件列表选择后重试。',
    );
  }
  if (BUILTIN_PLUGIN_MODULES.some((definition) => definition.manifest.id === id)) {
    throw new HostError(
      'BUILTIN_PLUGIN_IMMUTABLE',
      '随应用发行的插件不能从此处删除。可在插件设置中停用对应能力。',
    );
  }
  const survey = await surveyKernelPlugins({ layout: host.process.layout });
  const discovered = survey.entries.find((one) => one.id === id);
  const rejected = survey.rejected.find((one) => one.id === id);
  const root = discovered?.root ?? rejected?.root;
  if (root === undefined) {
    throw new HostError(
      'PLUGIN_NOT_FOUND',
      `插件 ${id} 不在插件目录中，因此无法删除。它可能已经被移除。请返回插件列表确认当前状态。`,
    );
  }

  stagedOf(host).delete(id);
  let operationError: unknown;
  const dropped = await revokeKernelPluginContributions(host, id, async () => {
    try {
      await revokeKernelPluginTrust({ layout: host.process.layout, pluginId: id });
    } catch (error) {
      operationError = error;
    }
    try {
      await removeManagedDirectory(host.process.layout.pluginsDir, root);
    } catch (error) {
      operationError ??= error;
    }
  });
  if (operationError !== undefined) {
    throw operationError;
  }
  return {
    id,
    removed: true,
    wasLoaded: dropped.wasLoaded,
    restartRequired: dropped.wasLoaded || dropped.hadPromptDirs,
  };
}

/**
 * 用户在插件页上把一次点头收回去。**撤账本 + 摘掉本进程里的能力面。**
 *
 * 与 {@link approveKernelPlugin} 对称，但**不核对摘要**：批准针对的是某一份具体
 * 内容（用户看着卡片点的头），而撤销针对的是**这个包**——他要收回的是"这个东西
 * 能在我的运行时里跑"这件事，那与它此刻是哪一份内容无关。真要求摘要一致的话，
 * 一个刚刚被改过内容的包反而撤不掉，而那正是最该撤的情形。
 *
 * **盘上没有这个包时抛**：那说明目录已经被删掉了，而删掉的包本来就不会再被载入，
 * 悄悄返回成功会让用户以为自己刚刚做成了一件事。这一页上**没有刷新按钮**
 * （`loadKernelPlugins` 只在启动与批准/停用之后回灌），所以那句话指的动作是
 * 「恢复目录后重新批准」，不是「刷新一下」。
 *
 * **账本里没有这条记录不是错误**——撤销是幂等的，一个没批过的包本来就处在
 * "已停用"这个状态。
 */
export async function revokeKernelPlugin(
  host: ToposHost,
  id: string,
): Promise<KernelPluginRevocation> {
  const survey = await surveyKernelPlugins({ layout: host.process.layout });
  if (!survey.entries.some((one) => one.id === id)) {
    throw new HostError(
      'PLUGIN_NOT_FOUND',
      `插件 ${id} 不在插件目录中，因此无法停用。` +
        '它可能已被移除，或其清单文件已损坏。若该目录已被删除，该插件不会再被载入；' +
        '若您希望它继续可用，请恢复该目录后重新批准。',
    );
  }
  /*
   * **先作废那次还没兑现的许可，再撤账本。**
   *
   * `approveKernelPlugin` 是「先往 `staged` 里放一次点头，再去 reload」；若那一轮
   * 装配还在飞时用户对同一个包点了停用，撤销删掉账本记录之后，在飞的装配走到
   * `confirmKernelPlugin` 仍会从 `staged` 里拿到那次点头，于是记录又被写回去——
   * 用户的撤销从账本到进程被整个抹掉，而没有任何一处报错。
   *
   * **它今天被下面那条队列覆盖着，单独删掉它测不出差别**——如实记在这里。
   *
   * 撤账本与摘贡献一起排进了装配那条串行队列（下面那个回调），于是那一轮装配
   * 要么整个在撤销之前、要么整个在之后，`staged` 里那次点头没有机会插进中间。
   * 变异检验（删掉这一行）因此杀不死。
   *
   * 仍然留着，是因为它表达的是**另一件事**：用户收回了点头，那次还没兑现的点头
   * 就该当场作废——这与"两件事在同一条队列里"是两条独立的理由，而后者是当前
   * 实现的性质，不是这条语义的保证。谁要动队列那一侧，这一行是仅剩的那道。
   */
  stagedOf(host).delete(id);
  const dropped = await revokeKernelPluginContributions(host, id, () =>
    revokeKernelPluginTrust({ layout: host.process.layout, pluginId: id }),
  );
  return {
    id,
    wasLoaded: dropped.wasLoaded,
    /*
     * **装着过就要重启**：那一刻它的代码已经进了本进程的模块表，此后拿不出来。
     * 提示词单列一档是因为它可以在"没装上"的情况下仍然留着（贡献攒在装配账里、
     * 已打开的工作区早就读过了）。
     */
    restartRequired: dropped.wasLoaded || dropped.hadPromptDirs,
  };
}

/** 一次批准的结局。**没装上的一定带理由**，不留"就是没起来"。 */
export interface KernelPluginApproval {
  readonly id: string;
  readonly loaded: boolean;
  readonly restartRequired?: boolean;
  readonly reason?: string | undefined;
}

/**
 * 用户在插件页上点了头。**落账本 + 当场装一轮。**
 *
 * `digest` 由客户端递上来，只用于**核对**：它是用户在卡片上看到并据以判断的那一份。
 * 与这一刻磁盘上重算的对不上，说明他看的已经不是现在这一份了——那时正确的处置是
 * 拒绝并让他重看一次，而不是"反正他点了同意"。
 */
export async function approveKernelPlugin(
  host: ToposHost,
  id: string,
  digest: string,
): Promise<KernelPluginApproval> {
  const survey = await surveyKernelPlugins({ layout: host.process.layout });
  const entry = survey.entries.find((one) => one.id === id);
  if (entry === undefined) {
    throw new HostError(
      'PLUGIN_NOT_FOUND',
      `插件 ${id} 不在插件目录中，或它的清单无法解析，因此无法批准。` +
        '请确认该插件目录仍然存在、清单文件完整，然后在「插件」页重新批准。',
    );
  }
  if (entry.digest !== digest) {
    throw new HostError(
      'PLUGIN_DIGEST_STALE',
      `插件 ${id} 的内容已与您审阅时不一致（当前摘要为 ${entry.digest}），本次不予加载。` +
        '批准针对的是某一份具体内容，而非插件名称。请重新审阅该目录下的代码后再决定是否批准。',
    );
  }
  if (loadedKernelPluginsOf(host).has(id)) {
    return { id, loaded: true };
  }
  if (kernelPluginRestartRequired(host, id)) {
    if (entry.verdict.kind !== 'trusted') {
      throw new HostError(
        'PLUGIN_RESTART_REQUIRED',
        `该插件已有等待重启的版本，当前内容又发生了变化。请先重新启动 ${BRAND_NAME}，再审阅并批准新的内容。`,
      );
    }
    return {
      id,
      loaded: false,
      restartRequired: true,
      reason: `插件资源需要重新启动 ${BRAND_NAME} 后启用。`,
    };
  }
  const table = stagedOf(host);
  table.set(id, digest);
  try {
    const outcomes = await reloadKernelPlugins(host);
    const mine = outcomes.find((one) => one.id === id);
    if (mine === undefined || !mine.loaded) {
      return {
        id,
        loaded: false,
        ...(kernelPluginRestartRequired(host, id) ? { restartRequired: true } : {}),
        reason: mine?.reason ?? '本轮装配未加载该插件。',
      };
    }
    return { id, loaded: true };
  } finally {
    /*
     * **没被兑现的那一次许可不许留过夜。** 装配没走到它（比如它中途被删了）时，
     * 表里会留下一条"用户批过 id + 摘要"——下一轮装配撞上同一份内容就会被它
     * 放过去，而那一次点头早已过期。
     */
    table.delete(id);
  }
}

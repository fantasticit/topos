/**
 * 内核级插件的**运行时加载**：从插件目录发现的一批包 → 装进本进程的扩展注册表。
 *
 * ## 这个模块存在的前提是一条被推翻的裁决
 *
 * 本模块此前那个位置放的是 `host.ts`——**把三方代码推到别的进程里**的宿主。
 * 那条裁决已被用户推翻（原文、推翻理由与现在靠什么兜底，逐条写在 `types.ts` 开篇）。
 * 于是这里做的正是那条裁决当初明令不做的事：**三方 JS 模块被 `import` 进主进程，
 * 与 core 同权限**。
 *
 * 因此本模块的形状由一句话决定：**门禁全部压在授信那一道上**（`trust.ts`）。
 * 具体到代码里就是一条顺序约束——
 *
 * > **授信判定必须完整地跑在 `import()` 之前。**
 *
 * 不是风格问题：`import()` 会执行插件的顶层代码。等到 `activate` 再拦，拦到的是
 * 一个已经跑完一整个文件的进程。本模块每一条早返回都是为了守住这个顺序。
 *
 * **沙箱在这里一个字都不参与。** 内核级插件按定义就在沙箱之外——同进程同权限，
 * 没有可施加限制的边界。将来若有人以为"反正有沙箱兜着"：没有，闸口只有授信一道。
 *
 * ## 一个插件炸了怎么办：跳过它，逐次留痕，宿主照起
 *
 * 与 `plugin-tools.ts` 的 fail-closed 不冲突，两句话答的是不同的问题：**能不能信任
 * 它**这件事上不确定即拒绝（没有授信记录就不加载）；**它自己坏没坏**这件事上，
 * 一个装坏了的插件不该让整台机器起不来。留痕的形态照抄宿主的 `emitUnconfined`：
 * 静默跳过等于这个插件从此人间蒸发，而用户以为它装上了。
 *
 * **加载成功也逐次留痕**，理由与 `emitUnconfined` 一模一样：「这次有一份三方代码
 * 拿到了 core 的全部权限」是最不该悄悄发生的那类事实，它不该只在第一次点头时说一遍。
 */
import { pluginTrustVerdict, upsertTrustRecord } from './trust.js';
import type {
  PluginTrustPrompt,
  PluginTrustRecord,
  PluginTrustRequest,
  PluginTrustStore,
} from './trust.js';
import type { KernelPluginManifest, PluginErrorCode, PluginId } from './types.js';

/**
 * 一个**已发现、已解析清单、已算好摘要**的插件包。
 *
 * 三件事都发生在本模块之外（Node 侧 `node/kernel-plugins.ts`），因此本模块不碰
 * 文件系统，也就谈不上"为了拿点元数据顺手 import 一下"——那正是清单驱动
 * 这套东西最容易被绕开的地方。
 */
export interface KernelPluginPackage {
  readonly manifest: KernelPluginManifest;
  /** 包根的绝对路径。确认卡片上"它到底是磁盘上的哪一个目录"就是它。 */
  readonly root: string;
  /** 入口的绝对路径，已相对包根解析且校验过不越界。 */
  readonly entryPath: string;
  /** 内容摘要，授信判定的**唯一**判据。 */
  readonly digest: string;
}

/**
 * 插件模块的形状：**一个 `activate`，仅此而已**。
 *
 * 注册表的类型由调用方给（泛型 `R`）——它的形状归扩展注册表那一侧定义，
 * 本模块只负责把它原样递过去。写成泛型而不是 `unknown` / `object` 是刻意的：
 * 注册面定下来那天，组合根填上真类型即可，这里一行都不用改。
 */
export interface KernelPluginModule<R> {
  activate(registry: R): void | Promise<void>;
}

export const PLUGIN_NOTICE_CODES = [
  /** 这次真的把一份三方代码加载进了本进程。**逐次**留痕。 */
  'PLUGIN_KERNEL_LOADED',
  /**
   * 它实际注册的东西里，有一些**不在它声明过的那份名单上**。
   *
   * 不是拒绝：它已经跑完了，而且声明本来就不是运行期强制（`types.ts` 写死了这一条）。
   * 这条痕存在的全部理由是让确认卡片上那句"它声明要注册这些"作数——一份说一套做
   * 一套的插件，至少要在它跑完的那一刻被指着名字说出来，下一次授信才有得判。
   */
  'PLUGIN_UNDECLARED',
  /** 没有授信记录 / 摘要变了 / 没有确认通道，因此没加载。 */
  'PLUGIN_UNTRUSTED',
  /** 授信过了，但清单、`import()` 或 `activate` 出了问题。 */
  'PLUGIN_LOAD_FAILED',
] as const;
export type PluginNoticeCode = (typeof PLUGIN_NOTICE_CODES)[number];

/**
 * 一条留痕。**不是会话事件**：加载发生在任何会话建立之前，那时没有日志可写、
 * 也没有转录可显示。宿主拿它做什么（写诊断、等会话建起来再补一帧）是宿主的事。
 */
export interface PluginLoadNotice {
  readonly pluginId: PluginId;
  readonly level: 'warn' | 'error';
  readonly code: PluginNoticeCode;
  readonly message: string;
}

/** 一个插件这一次的结局。**没加载的一定带 `code` 与理由**，不留"就是没起来"。 */
export interface KernelPluginOutcome {
  readonly id: PluginId;
  readonly loaded: boolean;
  readonly code?: PluginErrorCode;
  readonly reason?: string;
}

/**
 * core 那两张**全局**注册表此刻的样子：模型可见事件的类型名、拦截器的 id。
 *
 * 做成一个函数而不是直接在本模块里 `import` 那两张表，是为了让本模块继续不认识
 * `session/` 与 `composition/`——它今天只依赖 `trust.ts` 与 `types.ts`，而对账
 * 这件事不值得让加载器反过来依赖它加载的东西所注册进去的地方。用例因此也不必
 * 真的往全局表里塞东西（那会在同一个进程里的其它用例之间串味）。
 *
 * **工具不在这里**：它没有全局表，也不该有（贡献的工具要按运行受专家白名单裁剪）。
 * 于是"它声明的工具名与实际贡献的对不对得上"这件事在装配期算不出来，
 * 这是本对账已知够不着的一半。
 */
export interface GlobalRegistrationSnapshot {
  readonly events: readonly string[];
  readonly interceptors: readonly string[];
  readonly capabilities?: readonly string[] | undefined;
  readonly control?: readonly string[] | undefined;
  readonly cli?: readonly string[] | undefined;
  readonly lifecycle?: readonly string[] | undefined;
  readonly diagnostics?: readonly string[] | undefined;
  readonly services?: readonly string[] | undefined;
  readonly runtime?: readonly string[] | undefined;
  readonly presentations?: readonly string[] | undefined;
}

export interface KernelPluginLoadOptions<R> {
  readonly packages: readonly KernelPluginPackage[];
  /** 递给每个插件的注册面。形状由扩展注册表那一侧定，本模块不解释。 */
  readonly registry: R;
  /**
   * **按插件绑一份注册面**。给了就用它，不给就每个插件都拿同一个 `registry`。
   *
   * 存在的理由只有一个，而且是可验证的那种：**收下来的东西要记在谁名下**。
   * 一份共用的注册面收得下所有人的贡献，却答不出"这个专家是哪个包带来的"——
   * 于是两个插件带来同名专家时，能说的只有"有人撞了"。而用户要做的动作是
   * **删掉其中一个包**，他必须知道是哪两个。
   *
   * 本模块仍然一个字都不解释这份注册面的形状（泛型 `R`），它只负责按包递对人。
   *
   * **第二个参数是包根**，因为这里是全链路上唯一同时握着"哪个插件"与"它在磁盘上
   * 的哪个目录"的地方。插件贡献里那些**包根下的相对路径**（提示词目录）要拼成绝对
   * 路径才认，而包根是运行时已知的事实——不递下去，就只能让每个插件作者各自用
   * `import.meta.url` 现算一遍，那是把一件确定的事外包给三方。
   */
  readonly registryFor?: ((pluginId: PluginId, packageRoot: string) => R) | undefined;
  readonly trust: PluginTrustStore;
  /**
   * 当场确认的通道。**不给就一个都不加载**（拒绝是默认）。
   *
   * 它不是 agent 的 `ask`，理由写在 `trust.ts` 的 `PluginTrustPrompt` 上：
   * 加载发生在运行通道存在之前，且这道闸防的正是模型自己。
   */
  readonly confirm?: PluginTrustPrompt | undefined;
  /**
   * 把入口变成一个模块。做成接缝是为了让本模块在用例里**根本不需要真的 import**——
   * 而"到底 import 了没有"恰恰是这里最要紧的那条断言。
   */
  readonly importModule: (entryPath: string) => Promise<unknown>;
  readonly onNotice?: ((notice: PluginLoadNotice) => void) | undefined;
  readonly now?: (() => number) | undefined;
  /**
   * 全局注册表的快照口。**给了才对账**，不给就只是不出这条声。
   *
   * 前后各取一次、按**差集**归给这一个插件：按全表算的话，第一个插件会被扣上
   * core 自己那七条拦截器的账。
   */
  readonly globalRegistrations?: (() => GlobalRegistrationSnapshot) | undefined;
  /** activate 失败时撤销这个插件已登记的全部贡献；缺席只用于自定义注册面。 */
  readonly rollbackPlugin?: ((pluginId: PluginId) => void | Promise<void>) | undefined;
}

interface Ctx<R> {
  readonly options: KernelPluginLoadOptions<R>;
  readonly now: () => number;
  records: readonly PluginTrustRecord[];
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function notice(ctx: Ctx<unknown>, one: PluginLoadNotice): void {
  ctx.options.onNotice?.(one);
}

function denied(
  ctx: Ctx<unknown>,
  pkg: KernelPluginPackage,
  code: PluginErrorCode,
  reason: string,
): KernelPluginOutcome {
  notice(ctx, {
    pluginId: pkg.manifest.id,
    level: code === 'plugin-untrusted' ? 'warn' : 'error',
    code: code === 'plugin-untrusted' ? 'PLUGIN_UNTRUSTED' : 'PLUGIN_LOAD_FAILED',
    message: `插件 ${pkg.manifest.id}（${pkg.root}）这次没有加载：${reason}`,
  });
  return { id: pkg.manifest.id, loaded: false, code, reason };
}

/**
 * 授信这一关。放行返回 `undefined`，否则返回**已经留过痕的**拒绝结局。
 *
 * 三种拒绝共用 `plugin-untrusted` 一个码（见 `types.ts`）：它们对加载的处置完全
 * 相同，区分只在给人看的那句话里。分成三个码只会诱人写出"这一种可以放宽"的分支。
 */
async function gate<R>(
  ctx: Ctx<R>,
  pkg: KernelPluginPackage,
): Promise<KernelPluginOutcome | undefined> {
  const verdict = pluginTrustVerdict(ctx.records, pkg.manifest.id, pkg.digest);
  if (verdict.kind === 'trusted') {
    return undefined;
  }
  const confirm = ctx.options.confirm;
  if (confirm === undefined) {
    return denied(
      ctx as Ctx<unknown>,
      pkg,
      'plugin-untrusted',
      '宿主没有提供当场确认的通道，而内核级插件与 core 同权限——没有人可问就没有人点过头。',
    );
  }
  const request: PluginTrustRequest = {
    id: pkg.manifest.id,
    root: pkg.root,
    digest: pkg.digest,
    registers: pkg.manifest.registers,
    ...(verdict.kind === 'changed' ? { approvedDigest: verdict.approvedDigest } : {}),
  };
  const approved = await confirm(request);
  if (!approved) {
    return denied(
      ctx as Ctx<unknown>,
      pkg,
      'plugin-untrusted',
      verdict.kind === 'changed'
        ? '它的内容与上次批准时不一致，用户这次没有同意。'
        : '用户没有同意加载它。',
    );
  }
  const record: PluginTrustRecord = {
    id: pkg.manifest.id,
    digest: pkg.digest,
    approvedAt: ctx.now(),
    registers: pkg.manifest.registers,
  };
  await ctx.options.trust.approve(record);
  // 本轮内也要立刻生效：同一个 id 出现两次时，第二次不该再问一遍。
  ctx.records = upsertTrustRecord(ctx.records, record);
  return undefined;
}

function addedSince(before: readonly string[], after: readonly string[]): readonly string[] {
  const had = new Set(before);
  return after.filter((one) => !had.has(one));
}

function undeclaredNames(
  before: readonly string[] | undefined,
  declared: readonly string[] | undefined,
  after: readonly string[] | undefined,
  label: string,
): readonly string[] {
  return addedSince([...(before ?? []), ...(declared ?? [])], after ?? []).map(
    (one) => `${label} ${one}`,
  );
}

/**
 * 对账：这一个插件**实际往两张全局表里加的**，减去**它声明过的**。
 *
 * 差集而不是全表：按全表算的话，第一个插件会被扣上 core 自己那七条拦截器的账，
 * 而那条痕每次启动都出现，真正对不上的那一条从此淹在里面。
 */
function reportUndeclared<R>(
  ctx: Ctx<R>,
  pkg: KernelPluginPackage,
  before: GlobalRegistrationSnapshot,
  after: GlobalRegistrationSnapshot,
): void {
  const declared = pkg.manifest.registers;
  const surprises = [
    ...addedSince([...before.events, ...declared.events], after.events).map(
      (one) => `模型可见事件 ${one}`,
    ),
    /*
     * `declared.interceptors` 现在是结构化的（`{ id, order }`）——座次要能被授信
     * 卡片念出来。对账只认 id：这里回答的是"注册了没声明的东西吗"，而不是
     * "座次和声明的一样吗"。**后者今天答不出来**，因为全局表的快照只有 id；
     * 真要答，得让快照也带上 order，那是另一件事。
     */
    ...addedSince(
      [...before.interceptors, ...declared.interceptors.map((one) => one.id)],
      after.interceptors,
    ).map((one) => `拦截器 ${one}`),
    ...undeclaredNames(before.capabilities, declared.capabilities, after.capabilities, '能力'),
    ...undeclaredNames(before.control, declared.control, after.control, '控制方法'),
    ...undeclaredNames(before.cli, declared.cli, after.cli, '顶层命令'),
    ...undeclaredNames(before.lifecycle, declared.lifecycle, after.lifecycle, '生命周期'),
    ...undeclaredNames(
      before.presentations,
      declared.presentations,
      after.presentations,
      '事件呈现',
    ),
    ...undeclaredNames(before.diagnostics, declared.diagnostics, after.diagnostics, '诊断项'),
    ...undeclaredNames(before.services, declared.services, after.services, '作用域对象'),
    ...undeclaredNames(before.runtime, declared.runtime, after.runtime, '运行上下文'),
  ];
  /*
   * **`prompts` 与 `commands` 两档暂时不在对账里**，而这不是遗漏：对账的形状是
   * "全局表的前后差集"，而这两档今天还没有对应的全局表——它们由注册面代管，
   * 而注册面尚未接上（`topos-plugin-open-surface` tasks §1）。接上的那一刻要
   * 同时把它们并进这里，否则新开的两档会重演 `events` / `interceptors` 当初的
   * 形态：清单认得的比运行时兑现的多。
   */
  if (surprises.length === 0) {
    return;
  }
  notice(ctx as Ctx<unknown>, {
    pluginId: pkg.manifest.id,
    level: 'warn',
    code: 'PLUGIN_UNDECLARED',
    message:
      `插件 ${pkg.manifest.id}（${pkg.root}）注册了它未曾声明的内容：${surprises.join('、')}。` +
      '您批准时看到的声明中并没有这些项——它们本次已经生效（内核级插件与运行时同权限，' +
      '声明无法限制它的实际行为）。请据此判断下一次是否继续信任该插件。',
  });
}

/** 真正把它拉进本进程。**只有走到这里才 import**。 */
async function activate<R>(ctx: Ctx<R>, pkg: KernelPluginPackage): Promise<KernelPluginOutcome> {
  const before = ctx.options.globalRegistrations?.();
  try {
    const loaded = (await ctx.options.importModule(pkg.entryPath)) as Partial<
      KernelPluginModule<R>
    > | null;
    const activateFn = loaded?.activate;
    if (typeof activateFn !== 'function') {
      // **不是"加载成功但什么都没做"**：一个没有 activate 的模块与一个坏掉的模块
      // 在结果上一样（注册表里什么都没多），但只有说破了用户才知道该去修它。
      return denied(
        ctx as Ctx<unknown>,
        pkg,
        'plugin-load-failed',
        `入口 ${pkg.entryPath} 没有导出 activate 函数。`,
      );
    }
    const registry = ctx.options.registryFor?.(pkg.manifest.id, pkg.root) ?? ctx.options.registry;
    await activateFn.call(loaded, registry);
  } catch (error) {
    try {
      await ctx.options.rollbackPlugin?.(pkg.manifest.id);
    } catch (rollbackError: unknown) {
      return denied(
        ctx as Ctx<unknown>,
        pkg,
        'plugin-load-failed',
        `激活失败（${messageOf(error)}），且原子回滚失败（${messageOf(rollbackError)}）。`,
      );
    }
    return denied(ctx as Ctx<unknown>, pkg, 'plugin-load-failed', messageOf(error));
  }
  const after = ctx.options.globalRegistrations?.();
  if (before !== undefined && after !== undefined) {
    reportUndeclared(ctx, pkg, before, after);
  }
  notice(ctx as Ctx<unknown>, {
    pluginId: pkg.manifest.id,
    level: 'warn',
    code: 'PLUGIN_KERNEL_LOADED',
    message:
      `插件 ${pkg.manifest.id}（${pkg.root}）已加载至当前进程，与运行时同权限——` +
      '它不受沙箱约束，唯一的控制点是您此前的那次批准。',
  });
  return { id: pkg.manifest.id, loaded: true };
}

/**
 * 加载一批内核级插件。**逐个独立**：一个失败不影响其余，返回值逐条给出结局。
 *
 * 账本读不出来时**一个都不加载**：来路不明的授信状态一律当作没授信。这一条与
 * "一个插件炸了只跳过它"不矛盾——那是插件坏了，这是门禁本身坏了。
 */
export async function loadKernelPlugins<R>(
  options: KernelPluginLoadOptions<R>,
): Promise<readonly KernelPluginOutcome[]> {
  const ctx: Ctx<R> = {
    options,
    now: options.now ?? ((): number => Date.now()),
    records: [],
  };
  try {
    ctx.records = await options.trust.read();
  } catch (error) {
    return Object.freeze(
      options.packages.map((pkg) =>
        denied(
          ctx as Ctx<unknown>,
          pkg,
          'plugin-untrusted',
          `授信账本读不出来（${messageOf(error)}），因此这一轮没有任何插件被信任。`,
        ),
      ),
    );
  }

  const outcomes: KernelPluginOutcome[] = [];
  for (const pkg of options.packages) {
    // eslint-disable-next-line no-await-in-loop -- 逐个加载是有意的：确认要一个一个问，
    // 并发弹窗会让用户分不清自己在批谁。
    const refused = await gate(ctx, pkg);
    // eslint-disable-next-line no-await-in-loop -- 同上；且插件之间可能有注册顺序依赖。
    outcomes.push(refused ?? (await activate(ctx, pkg)));
  }
  return Object.freeze(outcomes);
}

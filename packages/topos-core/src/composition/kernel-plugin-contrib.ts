/**
 * 三方插件的四条**新**贡献路径：提示词目录、模型可见事件、运行拦截器、斜杠命令。
 *
 * 工具与专家那两条不在这里——它们是**装配期收集面**（收下来交给组合根，见
 * `kernel-plugins.ts`）。这四条不同：它们最终都落进**进程级的表**，因此这里做的事
 * 是"替插件去调那张表，并在调之前把该拦的拦掉"。
 *
 * ## 为什么替它调，而不是让它自己调
 *
 * 插件通过统一 registry 获得带所有者的注册面，而不是自己操作进程表。
 * Node 依赖由包管理器提供；注册面是可撤销与冲突裁决的边界，不是同 realm 的安全沙箱。
 *
 * 原因是：**替它调，才有地方拦。** 插件自己调那张表的话，
 * 下面这四道闸一道都不存在——
 *
 *  1. 投影器凭空拼接 → 那段正文重建不出来（`guardModelVisibleProjector`）；
 *  2. 拦截器使用非法序号或重名 → 阶段内顺序不再可判定；
 *  3. 提示词节落到安全约束节之前 → 一个字都不报；
 *  4. 节 id 撞了 core 的 → 谁先注册谁活。
 *
 * ## 仍然走那两张全局表，不自攒数组
 *
 * `plugin/loader.ts` 的 `reportUndeclared` 按**全局表的前后差集**报
 * `PLUGIN_UNDECLARED`（"注册了它未曾声明的内容"）。这里若自己攒一份数组，
 * 差集恒为空，那条声当场哑掉——而 `events` / `interceptors` 两栏恰恰是本轮才第一次
 * 真正可用。撤销句柄照样拿得到，摘除不受影响。
 */
import {
  PLUGIN_ORDER_RANGE,
  pluginSectionIdPrefix,
  sanitizePluginId,
  type SectionOrigin,
} from '../prompt/section.js';
import type { PromptDirectory } from '../prompt/watch.js';
import {
  guardModelVisibleProjector,
  registerModelVisibleEvent,
  type FabricatedProjectionNotice,
  type ModelVisibleProjector,
} from '../session/model-visible.js';
import type { Disposer } from '../registry/index.js';

import { registerRunInterceptor, type RunInterceptor } from './interceptors.js';

/**
 * 把插件 id 净化成一个**合法的提示词标志**。
 *
 * `prompt/section.ts` 的 `FLAG_CONDITION` 是 `/^(!?)([A-Za-z_][A-Za-z0-9_.]*)$/`
 * ——只认字母、数字、下划线、点。而插件 id 是 npm 包名：`topos-plugin-weather`
 * 带连字符，`@acme/thing` 还带 `@` 与 `/`。因此**不能**直接用 id 当标志，
 * 也不能用 `plugin:<id>` 那种写法（冒号先挂，连字符再挂，`INVALID_CONDITION`）。
 *
 * **不改那条正则**：它是 core 自己的节也在用的共享解析器，为第三方放宽它，等于让
 * 一条只影响插件的需求去动所有节的语法。
 *
 * 映射必须**可预测**：这个标志要由插件作者亲手写进自己节的 `when:`，所以不能带哈希、
 * 不能带序号——作者算不出来的名字等于没有名字。
 *
 * | 插件 id                | 标志                          |
 * | ---------------------- | ----------------------------- |
 * | `topos-plugin-weather` | `plugin.topos_plugin_weather` |
 * | `@acme/thing`          | `plugin.acme_thing`           |
 *
 * 第二行**没有**前导下划线，那是刻意的：同一个净化结果还要拼成节 id 的前缀
 * （`<净化>.<节名>`），而节 id 的正则首字符不许是下划线。规则的完整论证写在
 * `prompt/section.ts` 的 `sanitizePluginId` 上，这里只是它的一个消费者。
 *
 * **代价是可能撞车，而且这个代价比从前大**：`@acme/thing`、`acme-thing`、`acme_thing`
 * 三种写法如今映射到同一个标志（从前带作用域的那个独占一格）。撞车的处置不在
 * 这里，在装配那一层：撞上的几个插件提示词节都不装，并说清是哪几个——挑一个装等于让
 * "谁生效"取决于目录枚举顺序，换台机器就变，且不报错。
 *
 * **一个字母数字都不剩的 id 当场抛 `PromptError`**（`INVALID_PLUGIN_ID`），不返回
 * `plugin.`：那个标志会被所有此类插件共用，等于这道闸不存在。
 */
export function pluginPromptFlag(pluginId: string): string {
  return `plugin.${sanitizePluginId(pluginId)}`;
}

/** 插件贡献的东西没守住规矩时抛它。**当场抛而不是留痕**：见各处的理由。 */
export class KernelPluginContribError extends Error {
  readonly pluginId: string;

  constructor(pluginId: string, message: string) {
    super(message);
    this.name = 'KernelPluginContribError';
    this.pluginId = pluginId;
  }
}

/**
 * 提示词目录：**来源、三方标记与 order 区间由这里钉死，插件说了不算。**
 *
 * `PromptDirectory.origin` 今天已经是必填（漏标即 `MISSING_SECTION_ORIGIN`），但那道
 * 闸防的是**宿主**图省事；这里防的是**插件**：它完全可以递一个
 * `origin: { kind: 'core' }` 进来，那样它的正文就能落到 order 0–39——包括安全约束节
 * 之前。所以插件递进来的 `origin` **一律丢弃并改写**，不是"校验它写对没有"。
 *
 * `thirdParty` 走同一套手法，理由同源：这个标记决定它的节 id 要不要带
 * `<净化过的插件 id>.` 前缀（`prompt/watch.ts` 的 `loadDirectory`）。插件自称
 * "我不是三方"正好豁免掉那道闸，于是它又能把自己的节叫 `safety`。
 *
 * 静态官方定义与动态安装均经过这条路径；来源使用同一个 canonical package owner，
 * 不再给 builtin 保留免前缀闸的第二套装配规则。
 */
export function pluginPromptDirectory(pluginId: string, dir: PromptDirectory): PromptDirectory {
  assertPromptDirShape(pluginId, dir.dir);
  const origin: SectionOrigin = { kind: 'plugin', plugin: pluginId };
  return { ...dir, origin, thirdParty: true };
}

/** 路径里的分隔符：两种都认，因为这里不知道自己跑在哪个平台上。 */
const PATH_SEGMENT = /[\\/]/;
/** 绝对路径的两种形态：POSIX 的 `/x`，Windows 的 `C:\x` 与 UNC 的 `\\host\share`。 */
const ABSOLUTE_PATH = /^(?:[\\/]|[A-Za-z]:[\\/])/;

/**
 * 提示词目录的**路径形状**在注册那一刻就验掉。
 *
 * ## 为什么不能留到用的时候
 *
 * `loadPromptSections` 是 fail-closed 的（"目录不存在时端口会抛错，此处不兜底"），
 * 而它在 `openWorkspaceContext` 内部。于是插件递一个拼错的路径进来，后果**不是**
 * "这个插件的提示词没生效"——是**用户此后打开任何工作区都失败**，而抛出来的那句话
 * 说的是"某个提示词目录读不动"，与"是哪个插件"之间没有任何一条连线。用户要做的动作
 * 是删掉某一个包，那句话必须指得出名字。
 *
 * ## 为什么只验形状，不验"这个目录真的存在"
 *
 * core 这一层**不认识文件系统**：`plugin/manifest.ts` 有一条跳闸用例扫源码，确认解析
 * 路径上没有任何加载手段。存在性由宿主在传进来之前负责（它有 `prompt.fs` 那个接缝），
 * 这里负责的是把"一眼就知道不对"的那几种挡在门外，并把插件 id 写进错误。
 *
 * 挡的是四种，每一种都对应一个真实的坏结局：
 *
 *  - **空 / 只有空白**：多半是清单里的字段没填，而它会被当成当前目录；
 *  - **相对路径**：按谁的工作目录解析取决于宿主怎么起的进程，命令行与桌面端不是同一个；
 *  - **`..` 段**：插件的提示词目录没有任何理由往上走，而往上走就意味着它在读包外的东西；
 *  - **NUL**：它能把路径在系统调用那一层截断，于是校验看到的与真正打开的不是同一个路径。
 */
function assertPromptDirShape(pluginId: string, dir: string): void {
  const why = promptDirDefect(dir);
  if (why === undefined) {
    return;
  }
  throw new KernelPluginContribError(
    pluginId,
    `插件 ${pluginId} 贡献的提示词目录 ${JSON.stringify(dir)} ${why}：` +
      '这条路径要在打开工作区时被读，读不动会让用户此后打开任何工作区都失败。',
  );
}

/** 返回"哪儿不对"，形状没问题时返回 `undefined`。分成一个纯函数只为让上面那句好读。 */
function promptDirDefect(dir: string): string | undefined {
  if (dir.trim() === '') {
    return '是空的';
  }
  if (dir.includes('\u0000')) {
    return '含 NUL 字符';
  }
  if (!ABSOLUTE_PATH.test(dir)) {
    return '不是绝对路径（按谁的工作目录解析，取决于宿主怎么起的进程）';
  }
  return dir.split(PATH_SEGMENT).includes('..') ? '含向上越界的 .. 段' : undefined;
}

/**
 * 节 id 必须带 `<插件 id>.` 前缀。
 *
 * **这道判本身住在 `prompt/section.ts`**（`assertSectionIdAllowed`，由
 * `createPromptRegistry().register` 在注册每一节时执行）——那里才是撞车真正发生的地方。
 * 本函数是同一条规矩在**注册面这一侧**的入口：清单校验、插件页的预检这类还没拿到
 * `PromptSection` 的地方，用它先问一句，拿到的错误带着插件 id。
 *
 * 前缀用净化过的形态（与标志同一套字符集），因为节 id 自己的正则
 * （`/^[A-Za-z0-9][A-Za-z0-9._-]*$/`）虽然认连字符，但两套写法会让作者在同一份文件里
 * 写出两种拼法。**净化规则只有一份**（`sanitizePluginId`），两处各抄一遍必然分叉。
 */
export function assertSectionIdPrefixed(pluginId: string, sectionId: string): void {
  const prefix = pluginSectionIdPrefix(pluginId);
  if (!sectionId.startsWith(prefix)) {
    throw new KernelPluginContribError(
      pluginId,
      `插件 ${pluginId} 的提示词节 ${sectionId} 必须以 ${prefix} 开头：` +
        '不带前缀的节 id 撞上核心的节时，谁先注册谁活，而注册顺序是目录枚举顺序。',
    );
  }
}

export interface ModelVisibleContribOptions {
  /** 逮到凭空拼接时报上去。缺席即"没人看"，不是崩溃。 */
  readonly onFabricated?: ((notice: FabricatedProjectionNotice) => void) | undefined;
}

/**
 * 模型可见事件：**投影器一律套上守卫**，插件没有不套的选项。
 *
 * 守卫做的事见 `guardModelVisibleProjector`：每投一次当场跑 `fabricatedStrings`，
 * 判据非空即把这一次投影降级成"投影器不在场"。这条约束对仓内插件今天靠**用例**
 * 守着（memory / context / work 各有一条），而第三方的用例我们不跑——
 * 不套守卫，那条约束对它就只是一句劝告。
 */
export function registerPluginModelVisibleEvent<E>(
  pluginId: string,
  type: string,
  projector: ModelVisibleProjector<E>,
  options: ModelVisibleContribOptions = {},
): Disposer {
  const guarded = guardModelVisibleProjector<E>(
    type,
    projector,
    options.onFabricated ?? ((): void => undefined),
  );
  try {
    /*
     * 守卫返回 `Projection | undefined`，而全局表存的是 `ModelVisibleProjector`
     * （返回 `Projection`）。这一处收窄是**接线的最后一步**：`session/derive.ts` 已经
     * 按 `undefined` 判过空（"没登记"与"被降级"走同一条出口），所以表里存一个可能
     * 返回 `undefined` 的函数是安全的。断言写在这里、只写这一处，是为了让"谁在容忍
     * undefined"这件事有一个唯一的答案。
     */
    return registerModelVisibleEvent<E>(type, guarded as unknown as ModelVisibleProjector<E>);
  } catch (error) {
    /*
     * 撞了一个已注册的事件类型。原错误说得出"撞了"，说不出**是谁撞的**——而用户
     * 要做的动作是删掉某一个包，那句话必须指得出名字。
     */
    throw new KernelPluginContribError(
      pluginId,
      `插件 ${pluginId} 贡献的模型可见事件 ${type} 注册失败：${(error as Error).message}`,
    );
  }
}

/**
 * 运行拦截器：**来源显式传死**。
 *
 * `registerRunInterceptor(entry, origin = CORE_INTERCEPTOR_ORIGIN)` 的默认参数落回内置
 * ——那是照抄 `prompt/section.ts` 的既有形状。但缺省一旦在这条路上生效，插件拦截器
 * 会**静默注册成内置、order 区间闸完全不响**，而没有任何一处会报错
 * （`interceptor-order.test.ts` 里有一条用例专门钉住这个失效形态）。
 * 所以这里不用缺省，也不接受插件自报来源。
 */
export function registerPluginRunInterceptor(
  pluginId: string,
  interceptor: RunInterceptor,
): Disposer {
  const wrapped: RunInterceptor = {
    ...interceptor,
    attach(context) {
      if (context.config.promptContext?.flags?.[pluginPromptFlag(pluginId)] === false) {
        return undefined;
      }
      return interceptor.attach(context);
    },
  };
  return registerRunInterceptor(wrapped, { kind: 'plugin', plugin: pluginId });
}

/** 插件提示词节允许的 order 区间。转出只为让错误信息与文档说得出同一个数。 */
export { PLUGIN_ORDER_RANGE };

// ── 第二轮授信：赶没赶上这次工作区装配 ────────────────────────────────────────

/**
 * 一条提示词目录贡献。
 *
 * **结构化地写在这里，而不是从 `kernel-plugins.ts` import 它的
 * `KernelPluginPromptContribution`**：那个模块 import 本模块，反向再 import 一次就成环。
 * 两个形状必须保持结构兼容，`kernel-plugin-contrib.test.ts` 里那几条用例直接拿注册面
 * 吐出来的数组喂进来，形状一分叉就编译不过。
 */
export interface PromptDirectoryContribution {
  readonly pluginId: string;
  readonly directory: PromptDirectory;
}

/** 已经打开的那个工作区，装配时**实际**带着的提示词目录。 */
export interface OpenWorkspacePromptDirs {
  readonly promptDirs: readonly string[];
}

/** 一条没赶上本次工作区装配的提示词目录。字段就是那句话里要念的两样。 */
export interface MissedPromptDirectory {
  readonly pluginId: string;
  readonly dir: string;
}

/**
 * 这一轮收到的提示词目录里，**哪些已经错过了本次工作区装配**。
 *
 * ## 它为什么存在
 *
 * 桌面端支持二次批准插件（`topos-host/src/kernel-plugins.ts` 的 `alreadyLoaded`）：用户
 * 在插件页上又批了一个，当场把它接上。工具与专家累进 `state`，下次运行就生效；
 * **而 `promptDirs` 在 `openWorkspaceContext` 那一刻就定死了**，之后往收集面里再加多少
 * 个目录，已开的那个工作区都不会重读——那个插件的提示词节对它**永远不生效，且不报错**。
 *
 * 本轮的处置是**明说**，不是假装它已经生效了。core 这一侧给的因此不是修复，是一件
 * **事实**：宿主拿它去在插件页上说那句话。让 core 自己去重开工作区是错的——重开会丢掉
 * 会话上下文与正在跑的运行，那是宿主才有资格做的决定。
 *
 * ## 宿主怎么用
 *
 * 第二轮 `bootKernelPlugins` 之后，把当前打开的工作区实际用的那份 `promptDirs`
 * （没有工作区就传 `undefined`）连同 `registrar.promptDirectories` 一起递进来；
 * 结果非空就在插件页上按插件念出来。
 *
 * **`undefined` 与空数组是两回事**，刻意分开：`undefined` 是"一个工作区都没开过"
 * （命令行第一次装配就是这样），答案必须是"没有人错过"；空数组是"开着的那个工作区
 * 一个提示词目录都没带"，那才是真的全都错过了。合成一个的话，命令行会在每次启动时
 * 都对着一堆刚装好的插件说"下次打开工作区才生效"。
 */
export function promptDirectoriesMissedByOpenWorkspace(
  openWorkspace: OpenWorkspacePromptDirs | undefined,
  contributions: readonly PromptDirectoryContribution[],
): readonly MissedPromptDirectory[] {
  if (openWorkspace === undefined) {
    return [];
  }
  const assembled = new Set(openWorkspace.promptDirs);
  return contributions
    .filter((one) => !assembled.has(one.directory.dir))
    .map((one) => ({ pluginId: one.pluginId, dir: one.directory.dir }));
}

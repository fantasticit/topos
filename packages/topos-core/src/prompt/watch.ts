/**
 * 提示词来源：目录发现 + 缓存 + 热重载（design §9 的第一条必备性质）。
 *
 * 缓存与热重载是同一件事的两面。装配每一轮都会发生，每轮重扫目录、重读文件不可接受；
 * 但改了 md 要重启进程同样不可接受——提示词是最需要快速试错的东西，一次重启的代价
 * 足以让人放弃调整措辞。做法是：**缓存默认永久有效，由监听端口来失效它**。
 *
 * 于是"开发期启用热重载"变成一句配置而非一段条件代码：注入 `watcher` 就有热重载，
 * 不注入就没有。生产环境不注入，提示词在整个进程生命周期内固定——这正是线上要的
 * 确定性，也不必在代码里判断"当前是不是开发环境"（那种判断从来测不出来）。
 */
import type { Disposer } from '../registry/disposer.js';
import { combineDisposers, createDisposer } from '../registry/disposer.js';

import type { AssembledPrompt } from './assemble.js';
import { assemblePrompt } from './assemble.js';
import type { PromptFileSystem, PromptWatcher } from './ports.js';
import type {
  OrderRange,
  PromptContext,
  PromptRegistry,
  PromptSection,
  SectionOrigin,
} from './section.js';
import {
  CORE_ORIGIN,
  PromptError,
  assertOrderAllowed,
  createPromptRegistry,
  loadPromptSections,
  ownedSection,
} from './section.js';

export interface PromptDirectory {
  readonly dir: string;
  /**
   * 这个目录里的节算谁贡献的。**必须显式写，漏标即当场失败**（`MISSING_SECTION_ORIGIN`）。
   *
   * 从前这里可以不写、缺省落回核心，注释也写着「插件目录必须显式声明，否则区间约束
   * 形同虚设」——而那句话只是一条**纪律**，没有任何一处执行它。真实的失败形态：宿主
   * 图省事把某个插件的 prompts 目录当普通 `promptDirs` 传进去，[50, 89] 那道闸静默
   * 失效，那个插件的正文落到 order 0–39，**包括安全约束节之前**，一个字都不报。
   *
   * 组合根拿自己那几个目录（core 的 `prompts/`、宿主自己的人格节、宿主在运行时生成的
   * 那一节）当然是核心来源——但那也要**写出来**，因为写出来的时候人会看一眼自己写的
   * 是不是真话，而缺省不会让任何人看任何一眼。
   */
  readonly origin: SectionOrigin;
}

export interface PromptSourceOptions {
  readonly fs: PromptFileSystem;
  readonly dirs: readonly PromptDirectory[];
  /** 注入即开启热重载（开发期）。不注入则缓存长期有效。 */
  readonly watcher?: PromptWatcher;
  /** 覆盖插件允许的 order 区间。 */
  readonly pluginRange?: OrderRange;
}

export interface PromptSource {
  /** 代码注册一节（三方能力、宿主动态贡献）。返回幂等撤销句柄。 */
  register(section: PromptSection, origin?: SectionOrigin): Disposer;
  /** 当前全部节：目录里的 + 代码注册的。 */
  sections(): Promise<readonly PromptSection[]>;
  /** 装配一次系统提示词。 */
  assemble(context?: PromptContext): Promise<AssembledPrompt>;
  /** 手动失效目录缓存——没有监听端口时的退路。 */
  invalidate(): void;
  /** 停止监听。幂等。 */
  readonly dispose: Disposer;
}

/**
 * 漏标 `origin` 当场抛。
 *
 * **在造 `PromptSource` 的那一刻就查，而不是等到第一次装配**：这是一条纯配置错误，
 * 不必碰盘就能判定，而拖到装配时才发现意味着工作区已经开出来了、日志已经在写了，
 * 报出来的却是一个看起来像"提示词目录有问题"的错。
 *
 * 类型上它已经是必填字段，这道运行时闸守的是类型系统够不着的那一半：配置从
 * JSON / 环境变量来的宿主，`as` 断言，以及未编译的 JS 调用方。
 */
function assertOriginDeclared(dirs: readonly PromptDirectory[]): void {
  for (const entry of dirs) {
    if ((entry.origin as SectionOrigin | undefined) === undefined) {
      throw new PromptError(
        'MISSING_SECTION_ORIGIN',
        `提示词目录 ${entry.dir} 没有声明 origin；不声明的话 order 区间约束形同虚设，` +
          '插件的正文能落到安全约束节之前而不报错。核心自带的目录请显式写 CORE_ORIGIN。',
        { dir: entry.dir },
      );
    }
  }
}

/**
 * 一个目录里的每一节要过的闸：**order 区间**（`assertOrderAllowed`）对**所有** plugin 来源
 * 的目录都管——发行目录里的插件也不许把正文插到安全约束节之前，那条约束与"谁写的"无关。
 *
 * **节 id 前缀闸不在这条路上**：目录只来自发行目录（插件节使用各自声明的短名，无差别加闸
 * 会让它们当场全灭）。从前为运行时导入的三方目录留过 `PromptDirectory.thirdParty` 标记开闸，
 * 它的唯一写入点随旧 toposKernel 轨删除，D1 连字段带闸一并删去；代码注册的节仍过前缀闸
 * （`createPromptRegistry().register()`）。
 */
async function loadDirectory(
  fs: PromptFileSystem,
  entry: PromptDirectory,
  pluginRange: OrderRange | undefined,
): Promise<readonly PromptSection[]> {
  const origin = entry.origin;
  const sections = await loadPromptSections(fs, entry.dir);
  for (const section of sections) {
    // 文件里的节与代码注册的节走同一条区间校验：插件塞一个 `05-xxx.md` 进目录，
    // 与它调 register() 声明 order=5 是同一件事，不能只拦后者。
    assertOrderAllowed(section, origin, pluginRange);
  }
  return sections.map((section) => ownedSection(section, origin));
}

export function createPromptSource(options: PromptSourceOptions): PromptSource {
  const { fs, dirs, watcher } = options;
  assertOriginDeclared(dirs);
  const registry: PromptRegistry = createPromptRegistry(
    options.pluginRange === undefined ? {} : { pluginRange: options.pluginRange },
  );
  let cached: Promise<readonly PromptSection[]> | undefined;

  const invalidate = (): void => {
    cached = undefined;
  };

  const loadAll = async (): Promise<readonly PromptSection[]> => {
    const loaded = await Promise.all(
      dirs.map((entry) => loadDirectory(fs, entry, options.pluginRange)),
    );
    return loaded.flat();
  };

  const fileSections = (): Promise<readonly PromptSection[]> => {
    if (cached === undefined) {
      // 失败不入缓存：改好文件再装配一次就该恢复，而不是被一份坏缓存钉死。
      const pending = loadAll().catch((error: unknown) => {
        if (cached === pending) {
          invalidate();
        }
        throw error;
      });
      cached = pending;
    }
    return cached;
  };

  const sections = async (): Promise<readonly PromptSection[]> => [
    ...(await fileSections()),
    ...registry.sections(),
  ];

  const watching =
    watcher === undefined ? [] : dirs.map((entry) => watcher.watch(entry.dir, () => invalidate()));

  return {
    register: (section: PromptSection, origin: SectionOrigin = CORE_ORIGIN) =>
      registry.register(section, origin),
    sections,
    assemble: async (context: PromptContext = {}) => assemblePrompt(await sections(), context),
    invalidate,
    dispose: combineDisposers(...watching, createDisposer(invalidate)),
  };
}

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
  assertOrderAllowed,
  createPromptRegistry,
  loadPromptSections,
} from './section.js';

export interface PromptDirectory {
  readonly dir: string;
  /** 这个目录里的节算谁贡献的；缺省核心。插件目录必须显式声明，否则区间约束形同虚设。 */
  readonly origin?: SectionOrigin;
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

async function loadDirectory(
  fs: PromptFileSystem,
  entry: PromptDirectory,
  pluginRange: OrderRange | undefined,
): Promise<readonly PromptSection[]> {
  const origin = entry.origin ?? CORE_ORIGIN;
  const sections = await loadPromptSections(fs, entry.dir);
  for (const section of sections) {
    // 文件里的节与代码注册的节走同一条区间校验：插件塞一个 `05-xxx.md` 进目录，
    // 与它调 register() 声明 order=5 是同一件事，不能只拦后者。
    assertOrderAllowed(section, origin, pluginRange);
  }
  return sections;
}

export function createPromptSource(options: PromptSourceOptions): PromptSource {
  const { fs, dirs, watcher } = options;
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

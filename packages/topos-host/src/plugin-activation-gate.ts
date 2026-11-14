/**
 * **先开放控制面，插件在后台激活。**
 *
 * 冷启动的成本几乎全在载入插件上（Windows 实测 14 秒里插件占 9.5 秒），而第一屏要的工作区、
 * 会话列表与模型都不依赖插件代码。插件清单在发现阶段就有了（约 10 ms），所以界面可以先起来，
 * 激活完再广播一次目录失效：`use-catalog-invalidation` 会重读命令、目录与资产。
 *
 * ## 闸是白名单
 *
 * 激活期间只放行 {@link PLUGIN_INDEPENDENT_METHODS}，其余方法等激活结束。判错的代价因此不对称：
 * 漏列一个只是它多等一会儿；反过来默认放行的话，一次 `session.submit` 会拿到一份缺工具的运行，
 * 而这件事不报错。
 */
import type { ToposHost } from './host.js';
import type { StderrLike } from './health/index.js';
import type { PhaseMark } from './startup-timeline.js';

/** 第一屏要读、且插件没激活时答案仍然成立的方法。命令与资产先给已知部分，失效后重读。 */
export const PLUGIN_INDEPENDENT_METHODS: ReadonlySet<string> = new Set([
  'workspace.list',
  'workspace.select',
  'model.list',
  'model.catalog.local-providers',
  'plugin.list',
  'plugin.commands',
  'expert.list',
  'desktop.settings',
  'session.list',
  'session.list-all',
  'session.holder',
  'session.is-empty',
]);

const gates = new WeakMap<ToposHost, Promise<void>>();

/** 这个方法此刻该不该等。没有闸（激活已结束、或本来就不是后台激活）时立刻返回。 */
export async function pluginsSettledFor(host: ToposHost, method: string): Promise<void> {
  if (!PLUGIN_INDEPENDENT_METHODS.has(method)) {
    await gates.get(host);
  }
}

export interface PluginSettlingOptions {
  readonly deferred: boolean;
  /** 把启用集合兑现成激活结果。 */
  readonly activate: () => Promise<void>;
  readonly mark: PhaseMark;
  readonly stderr: StderrLike;
}

export interface PluginSettling {
  /** 监听之前的那一步：非后台模式在这里激活完，后台模式在这里关上闸。 */
  beforeListening(): Promise<void>;
  /** 端点记录写出之后的那一步：后台模式从这里开始激活。 */
  afterListening(): void;
}

export function createPluginSettling(
  host: ToposHost,
  options: PluginSettlingOptions,
): PluginSettling {
  const { activate, deferred, mark, stderr } = options;
  let open = (): void => undefined;
  return {
    beforeListening: async () => {
      if (!deferred) {
        await activate();
        return;
      }
      gates.set(
        host,
        new Promise<void>((resolve) => {
          open = resolve;
        }),
      );
    },
    afterListening: () => {
      if (!deferred) {
        return;
      }
      /*
       * **失败也要开闸。** 单个插件的失败已经记在它自己的状态上（「插件」页说得出原因）；
       * 这里把闸关死，等于让一个插件拖住全部后续请求，而界面只会一直等。
       */
      void activate()
        .catch((error: unknown) => {
          stderr.write(`[topos-host] 插件后台激活未全部完成：${String(error)}\n`);
        })
        .finally(() => {
          gates.delete(host);
          open();
          mark('plugins.settled');
          host.emitCatalog('plugins');
        });
    },
  };
}

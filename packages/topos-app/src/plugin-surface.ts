/**
 * # 插件的前端资源进页面这条路
 *
 * ## 裁决：**本轮没有隔离。这不是一层安全边界，是一条来源判定。**
 *
 * 这一段是本文件存在的主要理由，比下面那几十行代码重要。
 *
 * 上游同类产品（deepseek-harness）给插件代码做了一层"白名单"：把 `fetch` /
 * `setTimeout` / `require` 换成抛错陷阱。但 **`document` / `window` 从未被遮蔽**，
 * 它自己的求值器就直接 `document.head.append`。作者在代码注释里如实承认：
 *
 * > This is **API discipline, not a security boundary**.
 *
 * 我们面对的是同一道题，而**代价比它大**：它是 `127.0.0.1:3080` 上的一个浏览器
 * 页面，我们是 Tauri webview，这一页通着控制面 53 条 RPC。
 *
 * 摆在面前的只有两条路，第三条（"做一层看起来像隔离的东西"）**明确否掉**——
 * 那比什么都不做更糟，因为下一个读代码的人会以为有。
 *
 * ### 为什么闭包遮蔽在这里连"纪律"都算不上
 *
 * 插件资源是经 `import()` 进来的**真 ESM 模块**，它与应用代码在**同一个 realm**。
 * 遮蔽一层闭包参数对它毫无作用——它根本不经过那个闭包。就算改成 `new Function`
 * 包一层，同 realm 下绕过去的路是**列不完**的：`(0, eval)`、
 * `Function('return this')()`、任意一个 DOM 节点的 `ownerDocument.defaultView`、
 * 一次 `import()` 拿回来的任何模块。**列不完的名单不是名单。**
 *
 * ### 真做隔离要的是什么（本轮没做，写在这里是为了让下一轮有起点）
 *
 * 三条缺一不可，且都不是"加个包装函数"级别的工作：
 *
 *  1. **另一个 realm**——`<iframe sandbox>` 或 Worker，插件代码跑在里面，
 *     与主页面之间只有 `postMessage`；
 *  2. **一份显式的能力代理**——插件想做的每一件事都得经一条列出来的消息，
 *     宿主这边逐条判"这个插件许不许"；
 *  3. **UI 不许直通**——插件不能拿到真 DOM 节点，只能描述要画什么
 *     （L0 那层通用呈现描述已经建好了，正是这个形状）。
 *
 * 这三条的顺序不能反：没有 (1)，(2) 就是摆设；有了 (1) 而没有 (3)，插件只能画在
 * 一个方框里，做不成"插件决定它在界面上长什么样"。
 *
 * ### 那这一刀买到了什么
 *
 * 买到的是**来源**，不是**权限**：
 *
 *  - 只有插件目录里、**整棵树的摘要与用户批过的那一份一字不差**的包，
 *    它的资源才拿得到 URL（判定在宿主包的 `plugin-assets.ts`）；
 *  - 批过之后往目录里丢一个文件，摘要就变了，这条路当场关上；
 *  - 页面上不再驻留长期凭证（`host-endpoint.ts`），因此**被动读取**这一整类
 *    （崩溃转储、贴进日志的 `window` 快照）拿不到长期有效的东西。
 *
 * 它**没有**买到"插件代码拿不到控制面"。插件代码与应用代码同权限：它自己就能
 * `mintTicket()` 再开一条控制面连接。**授信是唯一的闸**，一旦点头就没有第二道。
 * 这句话必须留在这里，用来挡住将来那句「票据 / CSP 管着呢」——它们不管这个。
 *
 * ## 授信的是插件作者，不是插件目录里此刻躺着的那个文件
 *
 * 内核级插件是运行时从 `<home>/plugins/` 发现的，账本记的是**摘要**。所以"这个
 * 插件我信得过"这句话在系统里的准确形式是"**这一份内容**我批过"。目录里的字节
 * 一变，前一句话就不再适用于它，与作者是谁无关。
 */
import type { UiDisposer } from '@topos/ui-extension';

import { awaitPluginLoad } from './plugin-load-cancellation.js';
import { appUiExtensions, appUiModuleHost } from './ui-extensions.js';
import { pluginUiModuleOf, loadPluginStyles, loadPluginStylesheet } from './plugin-ui-module.js';
import { detectPlatform, type WindowPlatform } from './window-chrome.js';

/**
 * 壳注册的自定义协议。CSP 的 `script-src` 里放行的就是它。
 *
 * Windows 的 WebView2 把自定义协议映射成 `http://<scheme>.localhost/...`，
 * 其余平台是 `<scheme>://localhost/...`。两种都得认，否则一个平台上插件资源全 404。
 * 认这两种的地方有四处：Rust 侧的 `plugin_asset_path`、CSP 的四条指令、
 * 以及**这里的 `pluginAssetOriginOf`**——最后这个曾经只会拼一种。
 */
export const PLUGIN_ASSET_SCHEME = 'topos-plugin';

/**
 * 本轮的隔离档位。**`none` 是一个断言，不是一个待填的 TODO。**
 *
 * 留成一个值而不是一句注释，是为了让它可被断言、可被显示给用户：插件页说得出
 * "这个插件的前端代码与应用同权限"。将来真做了隔离，改这个值的人必须同时面对
 * 那条钉着它的用例。
 */
export const PLUGIN_SURFACE_ISOLATION = 'none';

/** 约定的入口。模块必须显式导出 `activateUi`，顶层副作用不构成注册协议。 */
export const PLUGIN_UI_ENTRY = 'ui/index.js';

const activeSurfaceDisposers = new Map<string, UiDisposer>();
const surfaceControllers = new Map<string, AbortController>();
const surfaceGenerations = new Map<string, number>();
let reconciliationGeneration = 0;

/** 卸载插件界面，并原子撤销该 owner 的全部贡献。 */
export function disposePluginSurface(pluginId: string): void {
  surfaceControllers.get(pluginId)?.abort();
  surfaceControllers.delete(pluginId);
  surfaceGenerations.set(pluginId, (surfaceGenerations.get(pluginId) ?? 0) + 1);
  const dispose = activeSurfaceDisposers.get(pluginId);
  activeSurfaceDisposers.delete(pluginId);
  try {
    dispose?.();
  } finally {
    if (appUiModuleHost.module(pluginId) === undefined) {
      appUiExtensions.disposeOwner(pluginId);
    }
  }
}

/**
 * 这一个 webview 上，插件资源的**源**长什么样。
 *
 * ## 为什么必须分平台，而不是「两种都试一遍」
 *
 * 先说事实：`topos-plugin.localhost` 在 macOS 上**解析得出来**（实测 `dig` /
 * `dns.lookup` 都回环回地址，RFC 6761 就是这么规定 `.localhost` 的）。所以在
 * macOS 上敲一条 `http://topos-plugin.localhost/...`，请求**不会**被壳的协议处理器
 * 接住——它是一次真的出网，落到环回 80 端口上**谁在听谁就答**。而这条路的下一步是
 * `import()`：答话的那个进程的字节会被当成 ESM 模块，求值在**本页这个 realm** 里，
 * 也就是文件头那份裁决说的「与应用代码同权限」。
 *
 * 「一次多余的探测往返」这个说法把代价算少了：多出来的不是一次往返，是一个
 * **本机任意监听者说了算的模块加载点**。所以判据只能是平台，不能是"试试看"。
 *
 * ## 平台从哪儿知道
 *
 * webview 里没有 `process.platform`。用的是 `navigator.userAgent`——**与标题栏、
 * 滚动条同一个判据**（`window-chrome.ts` 的 `detectPlatform`，那两处已经在产线上
 * 押着它了）。WebView2 的 UA 一定说得出 `Windows NT`，而 Tauri 不改 UA。
 *
 * **认不出就走自定义协议那一形态**，不走 http：猜错方向的代价不对称——猜成
 * 自定义协议最坏是这一页加载不出插件资源（浏览器里开发时本来就没有壳），
 * 猜成 http 则是上面那个模块加载点。
 */
function pluginAssetOriginOf(platform: WindowPlatform): string {
  if (platform === 'windows') {
    return `http://${PLUGIN_ASSET_SCHEME}.localhost`;
  }
  return `${PLUGIN_ASSET_SCHEME}://localhost`;
}

/**
 * 拼一条资源 URL。**插件 id 与相对路径各整体编码，各占一段。**
 *
 * 逐段编码（`split('/')` 之后一段一段编）看起来更自然，但它会把 `..` 原样留在
 * URL 里，而 URL 本身在到达壳之前会被 WebView 规范化一次——于是"发出去的路径"
 * 与"服务端收到的路径"可以不是同一个东西。整体编码之后 `/` 变成 `%2F`，这条
 * URL 就只有两段结构，规范化无从下手，服务端收到什么就是页面发了什么。
 *
 * 这**不是**在这里挡越狱——挡越狱的是 sidecar 那一侧的边界判定，那边有用例。
 * 这里只是不让传输过程改写请求。
 *
 * **源随平台变，`/plugin-asset/` 之后那一段不变**：后者正是 Rust 侧
 * `plugin_asset_path` 取走的东西，两个平台上得是同一段。
 */
export function pluginAssetUrl(pluginId: string, assetPath: string): string {
  const origin = pluginAssetOriginOf(detectPlatform(navigator.userAgent));
  return `${origin}/plugin-asset/${encodeURIComponent(pluginId)}/${encodeURIComponent(assetPath)}`;
}

/**
 * 一个插件的前端资源这一轮的结局。**没加载的一定带理由**，不留"就是没起来"。
 *
 * `absent` 与 `loaded: false` 是两件事，必须分得开：**大多数插件本来就没有前端
 * 资源**，把"它没有"和"它有但是坏了"合成一条，界面上要么天天报一堆无意义的错，
 * 要么把真正的故障一起吞掉。
 */
export interface PluginSurfaceOutcome {
  readonly pluginId: string;
  readonly loaded: boolean;
  /** 它压根没提供前端资源。**这不是故障**，不该报给用户。 */
  readonly absent: boolean;
  readonly reason?: string | undefined;
}

export interface LoadPluginSurfacesOptions {
  /** 插件页那份列表里的条目：只取**批过且这个进程里真装上了**的。 */
  readonly plugins: readonly {
    readonly id: string;
    readonly state: 'unknown' | 'changed' | 'trusted';
    readonly loaded: boolean;
    readonly digest?: string | undefined;
    readonly registers?: { readonly ui: readonly string[] } | undefined;
  }[];
  readonly loadStyle?: ((url: string) => Promise<UiDisposer>) | undefined;
  /** 动态导入。**注入是为了让用例能跑真模块**，生产上就是 `import()`。 */
  readonly importModule?: ((url: string) => Promise<unknown>) | undefined;
  /**
   * 先探一下这条 URL 通不通，回 HTTP 状态码。
   *
   * 有这一步是因为 `import()` 的失败**没有形状**：404、403 与"模块顶层抛了"
   * 给回来的都是一个 TypeError，分不开。分不开的直接后果是上面 `absent` 那条
   * 区分做不出来。多这一次往返换的是"每一种失败都说得出是哪一种"。
   */
  readonly probe?: ((url: string) => Promise<number>) | undefined;
  readonly onOutcome?: ((outcome: PluginSurfaceOutcome) => void) | undefined;
}

/**
 * 把已授信插件的前端资源拉进页面。
 *
 * **两道过滤，都不是这里的判据**：`state === 'trusted'` 与 `loaded` 都只是别处
 * 判定的**回声**——真正的闸在 sidecar 那一侧，页面这边就算把这两个条件删了，
 * 服务端照样不给。放在这里只是为了不去敲一条注定 403 的 URL。
 *
 * **一个插件起不来不许影响其余**：`import()` 会跑它的顶层代码，而那是三方代码，
 * 抛出是常态。逐个 catch，逐个留痕。
 */
export async function loadPluginSurfaces(
  options: LoadPluginSurfacesOptions,
): Promise<readonly PluginSurfaceOutcome[]> {
  const reconciliation = ++reconciliationGeneration;
  const load = options.importModule ?? ((url: string) => import(/* @vite-ignore */ url));
  const probe = options.probe ?? defaultProbe;
  const wanted = options.plugins.filter((one) => one.state === 'trusted' && one.loaded);
  const wantedIds = new Set(wanted.map((one) => one.id));
  for (const owner of surfaceGenerations.keys()) {
    if (!wantedIds.has(owner)) {
      disposePluginSurface(owner);
    }
  }
  const outcomes: PluginSurfaceOutcome[] = [];
  for (const plugin of wanted) {
    if (reconciliation !== reconciliationGeneration) {
      break;
    }
    // eslint-disable-next-line no-await-in-loop -- 顺序加载：插件的顶层代码之间
    // 可能有先后（后一个引前一个挂上的东西），并发起来那个顺序就没了。
    const outcome = await loadOne(plugin, load, probe, options.loadStyle ?? loadPluginStylesheet);
    outcomes.push(outcome);
    try {
      options.onOutcome?.(outcome);
    } catch {
      /* 观察者不拥有其他插件的装载生命周期。 */
    }
  }
  return outcomes;
}

async function defaultProbe(url: string): Promise<number> {
  const response = await fetch(url, { cache: 'no-store' });
  return response.status;
}

async function loadOne(
  plugin: LoadPluginSurfacesOptions['plugins'][number],
  load: (url: string) => Promise<unknown>,
  probe: (url: string) => Promise<number>,
  loadStyle: (url: string) => Promise<UiDisposer>,
): Promise<PluginSurfaceOutcome> {
  const pluginId = plugin.id;
  disposePluginSurface(pluginId);
  const generation = surfaceGenerations.get(pluginId);
  const controller = new AbortController();
  surfaceControllers.set(pluginId, controller);
  const entries = plugin.registers?.ui ?? [PLUGIN_UI_ENTRY];
  if (entries.length === 0) {
    return { pluginId, loaded: false, absent: true };
  }
  if (entries.length !== 1) {
    return { pluginId, loaded: false, absent: false, reason: '插件必须声明唯一的界面入口。' };
  }
  const url = versionedAssetUrl(pluginId, entries[0]!, plugin.digest);
  let status: number;
  try {
    status = await awaitPluginLoad(probe(url), controller.signal);
  } catch (error) {
    return { pluginId, loaded: false, absent: false, reason: messageOf(error) };
  }
  if (status === 404) {
    // 它就是没有前端资源。绝大多数插件都是这样，**这不是故障**。
    return { pluginId, loaded: false, absent: true };
  }
  if (status !== 200) {
    // 403 走这一支：插件在，但没批过或者内容变了。这条要让用户看见。
    return {
      pluginId,
      loaded: false,
      absent: false,
      reason: `界面资源不可用（HTTP ${status}）。`,
    };
  }
  return activateSurface(
    pluginId,
    generation,
    url,
    load,
    loadStyle,
    controller.signal,
    plugin.digest,
  );
}

function versionedAssetUrl(owner: string, path: string, digest?: string): string {
  const url = pluginAssetUrl(owner, path);
  return digest === undefined ? url : `${url}?v=${encodeURIComponent(digest)}`;
}

async function activateSurface(
  pluginId: string,
  generation: number | undefined,
  url: string,
  load: (url: string) => Promise<unknown>,
  loadStyle: (url: string) => Promise<UiDisposer>,
  signal: AbortSignal,
  digest?: string,
): Promise<PluginSurfaceOutcome> {
  let releaseStyles: UiDisposer | undefined;
  let releaseModule: UiDisposer | undefined;
  const current = (): void => {
    if (surfaceGenerations.get(pluginId) !== generation) {
      throw new Error('插件界面加载已取消。');
    }
  };
  const dispose = (): void => {
    try {
      releaseModule?.();
    } finally {
      releaseStyles?.();
    }
  };
  try {
    const runtime = await awaitPluginLoad(import('./plugin-ui-runtime.js'), signal);
    runtime.ensurePluginUiRuntime();
    current();
    const namespace = pluginUiModuleOf(await awaitPluginLoad(load(url), signal), pluginId);
    current();
    releaseStyles = await loadPluginStyles(
      (namespace.styles ?? []).map((path) => versionedAssetUrl(pluginId, path, digest)),
      loadStyle,
      signal,
    );
    current();
    const installed = appUiModuleHost.install(namespace);
    releaseModule = installed.dispose;
    activeSurfaceDisposers.set(pluginId, dispose);
    await awaitPluginLoad(installed.ready, signal);
    current();
    return { pluginId, loaded: true, absent: false };
  } catch (error) {
    try {
      dispose();
    } catch {
      /* 原始装载失败仍是本次结果的原因。 */
    }
    if (activeSurfaceDisposers.get(pluginId) === dispose) {
      activeSurfaceDisposers.delete(pluginId);
    }
    return { pluginId, loaded: false, absent: false, reason: messageOf(error) };
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

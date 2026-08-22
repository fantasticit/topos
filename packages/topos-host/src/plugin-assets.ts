/**
 * **已授信插件的前端资源**：哪些字节进得了页面。
 *
 * ## 这一层为什么在 Node 里，而不是在 Rust 壳里
 *
 * 壳那边只有一条自定义协议的出口，它自己**不做任何判定**，把请求原样转给这里
 * （带着它手上那枚长期令牌）。理由不是省事，是这条判定链的两个主人都在这一侧：
 *
 *  - **授信账本**（`<home>/users/plugin-trust.json`）与它的摘要算法在 core；
 *  - **路径边界判定**（先 realpath 再词法规范化）在 `@topos/core` 的
 *    `resolveWithinWorkspace`，沙箱用的是同一份。
 *
 * 让 Rust 自己判，就得在 Rust 里再实现一遍目录树摘要与软链解析。**同一条安全
 * 边界有两份实现**，而两份实现漂移的表现形式恰好是"某种写法能穿出去"——本仓
 * 已经为这类事付过账（`paths.ts` 文件头那条"顺序颠倒就是安全漏洞"）。
 *
 * ## 每一次请求都重算摘要，不缓存
 *
 * 这条路挡的正是「批准之后往插件目录里丢一个文件」。缓存一份"它是可信的"就是
 * 按时间开的一扇免确认窗口——窗口有多宽，那个丢进去的文件就有多久能进页面。
 *
 * 代价如实写在这里：一次请求要遍历并 hash **被请求的那一个包**的整棵目录树
 * （**含 `node_modules/`**，摘要范围那条裁决刻意不排除它）。带依赖的插件上这会很慢。
 * 这是本轮明知的取舍：fail-closed 且判据只有一个，比快但多一个窗口好。真要再优化，
 * 正确的方向是让摘要本身变便宜（比如按 mtime+size 预筛），**不是**把判定结果存起来。
 *
 * **"那一个包"这几个字是修过的**：这里曾经普查整个插件目录（逐包算摘要）再从
 * 结果里 `find` 出请求的那一个，于是每一次请求都替盘上其余每个包各 hash 了一遍树。
 * 一张 N 个头像的目录页 = N × 全量，全部落在 sidecar 那一条事件循环上——而同一条
 * 循环还在跑控制面的 WebSocket。砍掉这个放大**零安全代价**：判定的仍然是这个包
 * 此刻的全部内容，只是不再顺带把别人的也算一遍。判据由用例数着
 * （`plugin-assets.test.ts` 的 `digestedPackages`），不是靠人记得。
 *
 * ## 它不管的那一半
 *
 * 这一层回答的是"**谁的字节**进得了页面"。它一个字都不回答"这些字节跑起来之后
 * 拿得到什么"——那是页面那一侧的事，裁决写在 `topos-app/src/plugin-surface.ts`，
 * 结论是**本轮没有隔离**。别在这里读出"有闸把着所以插件跑不野"。
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  resolveWithinWorkspace,
  surveyKernelPlugins,
  type AgentHomeLayout,
  type PathResolver,
} from '@topos/core';

/**
 * **在页面里跑得起来的那一类字节。**
 *
 * 单独拎出来是因为它与别的资源不是同一件事：一张图进页面只是被画出来，一段 JS
 * 进页面是经 `import()` 在**本页这个 realm** 里求值——与应用代码同权限
 * （裁决全文在 `topos-app/src/plugin-surface.ts`，结论是本轮没有隔离）。
 */
const EXECUTABLE_TYPE = 'text/javascript; charset=utf-8';

/** 这条路上的 URL 前缀。壳的自定义协议与开发服都按它拼。 */
export const PLUGIN_ASSET_PREFIX = '/plugin-asset/';

/**
 * 发得出去的类型是**闭集**。
 *
 * 不猜、不兜底 `application/octet-stream`：一个能让插件目录里任意一种文件都流到
 * 页面上的出口，等于把"资源"扩大成"整个目录"。要多一种类型就在这里加一行，
 * 那一行是有人做的决定。
 */
const CONTENT_TYPES: ReadonlyMap<string, string> = new Map([
  ['.js', EXECUTABLE_TYPE],
  ['.mjs', EXECUTABLE_TYPE],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
]);

export interface PluginAssetRequest {
  readonly layout: AgentHomeLayout;
  readonly resolver: PathResolver;
  readonly pluginId: string;
  /** 插件目录内的相对路径，来自 URL，**未经信任**。 */
  readonly path: string;
}

export type PluginAssetResult =
  | { readonly ok: true; readonly bytes: Buffer; readonly contentType: string }
  | { readonly ok: false; readonly status: 403 | 404; readonly reason: string };

function refuse(status: 403 | 404, reason: string): PluginAssetResult {
  return { ok: false, status, reason };
}

/**
 * 拆 `/plugin-asset/<插件 id>/<插件目录内的相对路径>`。
 *
 * **百分号编码在这里就解开**：留到后面解等于让 `%2e%2e%2f` 绕过路径判定——
 * 判定看到的是一串没有 `..` 的字符，而文件系统看到的是 `../`。
 */
export function parsePluginAssetPath(
  pathname: string,
): { readonly pluginId: string; readonly path: string } | undefined {
  if (!pathname.startsWith(PLUGIN_ASSET_PREFIX)) {
    return undefined;
  }
  const rest = pathname.slice(PLUGIN_ASSET_PREFIX.length);
  const slash = rest.indexOf('/');
  if (slash <= 0 || slash === rest.length - 1) {
    return undefined;
  }
  const pluginId = safeDecode(rest.slice(0, slash));
  if (pluginId === undefined || pluginId === '') {
    return undefined;
  }
  const relative = safeDecode(rest.slice(slash + 1));
  if (relative === undefined || relative === '') {
    return undefined;
  }
  return { pluginId, path: relative };
}

function safeDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    // 坏编码不是"当字面量用"，是不认这条 URL。
    return undefined;
  }
}

/**
 * 取一个已授信插件目录下的资源。**任何一步不对都是拒绝**，没有降级。
 *
 * `403` 与 `404` 分得开是有用的：前者是"这个插件在，但你没批过它 / 它变了"，
 * 用户据此知道该去插件页点头；后者是"没有这个东西"。合成一个的话，第一种情形
 * 在界面上会显示成"插件坏了"，而它其实只差一次确认。
 */
export async function readPluginAsset(request: PluginAssetRequest): Promise<PluginAssetResult> {
  /*
   * **点名一个 id**。不点名的那个写法（普查整个目录再 `find` 出这一个）判定完全
   * 一样，代价却是 N 倍：盘上每多一个插件，每一次头像请求就多 hash 一棵树。
   */
  const survey = await surveyKernelPlugins({
    layout: request.layout,
    pluginId: request.pluginId,
  });
  const entry = survey.entries.find((one) => one.id === request.pluginId);
  if (entry === undefined) {
    const rejected = survey.rejected.find((one) => one.id === request.pluginId);
    return refuse(
      404,
      rejected === undefined
        ? `插件目录中没有 ${request.pluginId}。`
        : `插件 ${request.pluginId} 无法读取：${rejected.reason}`,
    );
  }
  if (entry.verdict.kind !== 'trusted') {
    return refuse(
      403,
      entry.verdict.kind === 'unknown'
        ? `插件 ${request.pluginId} 尚未被批准，其资源不会加载到页面中。请在「插件」页批准它。`
        : `插件 ${request.pluginId} 的内容已变更（已批准的摘要为 ${entry.verdict.approvedDigest}，` +
            `当前为 ${entry.digest}）。批准针对的是某一份具体内容，而非插件名称。` +
            '请在「插件」页重新审阅并批准。',
    );
  }
  const contentType = CONTENT_TYPES.get(path.extname(request.path).toLowerCase());
  if (contentType === undefined) {
    return refuse(403, `${request.path} 的文件类型不在允许发布的范围内。`);
  }
  /*
   * **可执行的字节要清单里声明过前端入口才发**（`registers.ui`）。
   *
   * 页面那一侧对每一个已授信且装上了的插件都会去探一次 `ui/index.js`，探得通就
   * `import()`。也就是说：一个只为「它贡献了一位专家」点的头，会让一段第三方代码
   * 与应用同权限地跑起来——**而确认卡片上从没提过这件事**。用户点头时看到的那份
   * 声明必须与实际发生的事是同一件。
   *
   * 判的是**声明了没有**，不是这个路径对不对：同 realm 的代码 `import` 进来的每一个
   * 文件都已经与它同权限，逐文件放行买不到任何东西，只会让模块图断在第二跳。
   *
   * 图片、样式、字体不受这一档影响：它们进页面是被画出来，不是被求值——专家头像
   * 走的正是那条路（`topos-expert-market` D3），一个只贡献专家的包必须发得出它的图。
   */
  if (contentType === EXECUTABLE_TYPE && entry.registers.ui.length === 0) {
    return refuse(
      403,
      `插件 ${request.pluginId} 的清单中未声明前端入口，因此 ${request.path} 不会加载到页面中。` +
        '插件的前端代码与应用同权限运行，而您批准时看到的声明中并没有这一项。' +
        '若该插件确应提供界面，请由插件作者在清单中声明前端入口；' +
        '下次批准时，它会出现在插件卡片的声明中。',
    );
  }
  return readWithinPlugin(entry.root, request, contentType);
}

async function readWithinPlugin(
  root: string,
  request: PluginAssetRequest,
  contentType: string,
): Promise<PluginAssetResult> {
  let resolved: string;
  try {
    /*
     * **与沙箱同一条判定**：先 realpath 逐段解析，再词法规范化，最后比边界。
     * 绝对路径也要过——"调用方给的是绝对路径所以它知道自己在干什么"在这里
     * 尤其不成立，调用方是一段 URL。
     */
    resolved = resolveWithinWorkspace(root, request.path, request.resolver);
  } catch {
    return refuse(403, `${request.path} 超出了该插件目录的范围。`);
  }
  try {
    const info = await stat(resolved);
    if (!info.isFile()) {
      // 目录不是资源。也不回 403：那等于替对端确认了"这里有个目录"。
      return refuse(404, `${request.path} 不是一个文件。`);
    }
  } catch {
    return refuse(404, `${request.path} 不存在。`);
  }
  return { ok: true, bytes: await readFile(resolved), contentType };
}

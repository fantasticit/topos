import { isLocalPageUrl } from '@topos/core/protocol';

/**
 * **把一个链接交给系统去打开。**
 *
 * ## 为什么需要这一层
 *
 * 转录里的链接渲染成 `<a href target="_blank">`（`MentionText.tsx` 的
 * `MarkdownLink`）。那在浏览器里是对的，在**桌面壳里什么都不会发生**——webview
 * 拦下新窗口请求，而壳此前没有任何一条路把它转给系统浏览器。用户点了一下，
 * 屏幕上毫无反应，也没有任何一处报错。
 *
 * ## 协议白名单**不在这里**
 *
 * 这一层只负责把点击转过去；「什么协议才允许被打开」由壳的 `open_external` 命令
 * 说了算（`lib.rs` 的 `OPENABLE_SCHEMES`）。判据必须在页面够不着的地方：这一页上
 * 跑着的不只有我们自己的界面，内核级插件贡献的 `ui/index.js` 与本应用同 realm、
 * 同权限——把校验放在这里，等于让被防的一方自己看门。
 *
 * ## 浏览器里照旧走原生行为
 *
 * 拿不到 `invoke`（开发时用浏览器开页面、或将来的 web 版）就返回 `false`，
 * 调用方据此**不阻止**默认行为，`target="_blank"` 原样生效。
 */
type InvokeFn = (command: string, args?: unknown) => Promise<unknown>;

export interface OpenLinkGlobals {
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
}

/** 壳里那条命令的名字。**只此一处**：两边各拼一遍，改名那天会悄悄不认。 */
export const OPEN_EXTERNAL_COMMAND = 'open_external';

/**
 * 这一下**能不能交给壳**。
 *
 * **必须是同步的**：调用方要在事件处理器里当场决定阻不阻止默认行为，而
 * `preventDefault` 过不了 `await`（等回来那一帧浏览器早就按原生行为处理完了）。
 * 拿它的返回值判断，浏览器里那条 `target="_blank"` 才留得住。
 */
export function desktopOpenerOf(globals: OpenLinkGlobals): InvokeFn | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

/**
 * 在桌面壳里打开一个链接。
 *
 * 回 `true` 表示壳收下了这一下；回 `false` 表示这里不是桌面壳（调用方本就不该
 * 阻止默认行为，判据见 {@link desktopOpenerOf}）。
 *
 * **壳拒绝时也回 `true`**：那一下确实被接管了，只是被拒了——协议不在白名单里。
 */
export async function openExternalLink(globals: OpenLinkGlobals, url: string): Promise<boolean> {
  const invoke = desktopOpenerOf(globals);
  if (invoke === undefined) {
    return false;
  }
  try {
    await invoke(OPEN_EXTERNAL_COMMAND, { url });
  } catch (error) {
    /*
     * **挡下来的那一下必须留下线索。**
     *
     * 这里此前是个光秃秃的 `catch {}`，注释还写着"留一条控制台噪音"——而那条噪音
     * 根本不存在：被 `await` 捕获的 rejection 不会自己打印。于是壳那句写成三段式的
     * 拒绝文案（`lib.rs` 的 `open_external`）进不了任何地方：不是提示、不是控制台、
     * 不是日志。用户点一个非白名单链接，**毫无反应、零线索**——与这一整块要根除的
     * 症状逐字相同，只是这次是我们自己盖住的。
     *
     * 仍然不弹窗、不派全局错误：转录里的链接不属于任何一次运行，而一次点击不该
     * 升级成一条打断当前工作的报错。控制台是这条链上唯一既留得住原话、又不抢
     * 用户注意力的地方。
     */
    // eslint-disable-next-line no-console -- 见上：这是这条拒绝唯一的落点。
    console.warn('[open-link]', error instanceof Error ? error.message : String(error));
    return true;
  }
  return true;
}

/**
 * 桌面端链接的唯一分流点：本机网页留在应用里，其余地址交给系统。
 *
 * **先判桌面壳，再判本机地址。** 浏览器开发环境没有右侧原生预览接管契约，若先调用
 * `previewLocal`，`MarkdownLink` 会阻止默认行为，却没有桌面壳替它兜底。
 *
 * `previewLocal` 缺席时（还没有当前会话）同样走系统打开器：一格网页必须属于某条会话，
 * 不能为了“不外跳”而吞掉一次用户点击。
 */
export async function openDesktopLink(
  globals: OpenLinkGlobals,
  url: string,
  previewLocal?: ((target: string) => void) | undefined,
): Promise<boolean> {
  if (desktopOpenerOf(globals) === undefined) {
    return false;
  }
  if (previewLocal !== undefined && isLocalPageUrl(url)) {
    previewLocal(url);
    return true;
  }
  return openExternalLink(globals, url);
}

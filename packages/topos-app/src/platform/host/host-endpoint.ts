/**
 * 宿主入口：**页面上只留端口，不留凭证。**
 *
 * ## 从前是什么样
 *
 * 壳把 sidecar 的**长期**令牌注进 `window.__TOPOS_TOKEN`（`lib.rs` 的
 * `inject_endpoint`），开发服往 HTML 里也塞同一份。页面里任何一段脚本一行就读得到，
 * 而它是控制面 53 条 RPC 的全部权限，**这个进程活多久它就有效多久**。
 *
 * 在没有外来 JS 的世界里那只是一个口子。插件的前端资源一旦能在这一页里跑，
 * 它就是那条路本身——所以这两件事同轮落地，不许分期。
 *
 * ## 现在是什么样
 *
 * 页面**要连了才去要一张票**：
 *
 *  - Tauri 里走 `invoke('mint_ticket')`，长期令牌留在 Rust 侧的进程状态里；
 *  - 开发服里走 `GET /__topos-ticket`，长期令牌留在 Vite 那个 Node 进程里。
 *
 * 换来的票据**只够建那一条 WebSocket、几十秒内有效、兑过一次就作废**
 * （账本在宿主包的 `ticket.ts`）。
 *
 * ## 三种情形，逐条交代它为什么不锁死
 *
 *  - **两条通道**：`/control` 与 `/agent` 是两条连接，**各要一张票**。一张票开两条
 *    是做不到的（服务端兑现即作废），所以这里必须是两次 `mintTicket()`。
 *  - **断线重连**：`watchHostBridge` 每一轮重试都重新 `resolveEndpoint()` 再 `connect()`，
 *    而票是**在 connect 的那一刻现要的**。因此重连拿的永远是新票，不存在"拿着一张
 *    已经兑过的票一直重试"这种自锁。**别把票缓存进 endpoint**——那正是一次性票据
 *    最容易死的地方。
 *  - **sidecar 重启**：端口变了、令牌变了、旧票随旧进程一起没了。壳会重新注入端口，
 *    而下一次 `mintTicket()` 走的是 Rust 手里**当前**那枚令牌，自然对上新进程。
 *  - **多窗口**：每个 webview 各自 `invoke`，各拿各的票；票据账本在 sidecar 那一侧，
 *    对它来说这只是多几张票。从前那条路是"每个窗口都被注入同一枚长期令牌"。
 */
export interface HostEndpoint {
  readonly port: number;
  /**
   * 换一张只够建**一条** WebSocket 的票。
   *
   * **每条连接、每次重连各调一次**，不要存下来重复用：服务端兑现即作废，
   * 存下来的那张第二次一定被拒，而现场看起来像"凭证是错的"。
   */
  mintTicket(): Promise<string>;
}

type InvokeFn = (command: string) => Promise<unknown>;

export interface HostGlobals {
  readonly __TOPOS_PORT?: number | undefined;
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
}

export const HOST_DISCOVERY_PATH = '/__topos-host';
/** 开发服上的换票口。Tauri 里没有这条路，那边走 `invoke`。 */
export const HOST_TICKET_PATH = '/__topos-ticket';
/** 页面重载丢掉注入值时，从桌面壳读取当前会话端口。 */
export const HOST_PORT_COMMAND = 'host_port';
/** Rust 侧那条换票 invoke 的名字。白名单里对得上的就是它。 */
export const MINT_TICKET_COMMAND = 'mint_ticket';

function invokeOf(globals: HostGlobals): InvokeFn | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}

export function readHostEndpoint(
  globals: HostGlobals,
  fetchImpl: typeof fetch = fetch,
): HostEndpoint | undefined {
  const port = globals.__TOPOS_PORT;
  if (typeof port !== 'number' || port <= 0) {
    return undefined;
  }
  return { port, mintTicket: () => mintTicket(globals, fetchImpl) };
}

/**
 * 要一张票。**两条路都走不通就抛**，不返回空串。
 *
 * 空串会被当成"有凭证只是它是空的"一路带到 URL 上，服务端回 401，而界面上显示的
 * 是"连接被拒绝"——真正的原因（这台机器上根本没有换票的路）在任何一层都看不见。
 */
async function mintTicket(globals: HostGlobals, fetchImpl: typeof fetch): Promise<string> {
  const invoke = invokeOf(globals);
  if (invoke !== undefined) {
    const ticket = await invoke(MINT_TICKET_COMMAND);
    if (typeof ticket === 'string' && ticket !== '') {
      return ticket;
    }
    throw new Error(
      '桌面客户端未能签发连接凭证，应用无法连接到后台服务。请重启应用；若仍未恢复，请重新安装。',
    );
  }
  const response = await fetchImpl(HOST_TICKET_PATH, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(
      `获取连接凭证失败（HTTP ${response.status}）：应用无法连接到后台服务。` +
        '请重启应用；若仍未恢复，请重新安装。',
    );
  }
  const body = (await response.json()) as { ticket?: unknown };
  if (typeof body.ticket !== 'string' || body.ticket === '') {
    throw new Error(
      '开发服务器未能签发连接凭证，应用无法连接到后台服务。请重启开发服务器后刷新页面。',
    );
  }
  return body.ticket;
}

export async function discoverHostEndpoint(
  globals: HostGlobals,
  fetchImpl: typeof fetch = fetch,
): Promise<HostEndpoint | undefined> {
  try {
    const response = await fetchImpl(HOST_DISCOVERY_PATH, { cache: 'no-store' });
    if (response.ok) {
      const body = (await response.json()) as { port?: unknown };
      const discovered = readHostEndpoint(
        { ...globals, __TOPOS_PORT: typeof body.port === 'number' ? body.port : undefined },
        fetchImpl,
      );
      if (discovered !== undefined) {
        return discovered;
      }
    }
  } catch {
    // Tauri 与无开发服时没有发现接口。
  }
  const injected = readHostEndpoint(globals, fetchImpl);
  if (injected !== undefined) {
    return injected;
  }
  const invoke = invokeOf(globals);
  if (invoke === undefined) {
    return undefined;
  }
  try {
    const port = await invoke(HOST_PORT_COMMAND);
    return readHostEndpoint(
      { ...globals, __TOPOS_PORT: typeof port === 'number' ? port : undefined },
      fetchImpl,
    );
  } catch {
    // 壳还没连上时由 watchHostBridge 的既有退避循环再试。
    return undefined;
  }
}

export function controlUrl(endpoint: HostEndpoint, ticket: string): string {
  return `ws://127.0.0.1:${endpoint.port}/control?token=${ticket}`;
}

export function agentUrl(endpoint: HostEndpoint, ticket: string): string {
  return `ws://127.0.0.1:${endpoint.port}/agent?token=${ticket}`;
}

declare global {
  interface Window {
    __TOPOS_PORT?: number;
  }
}

import type { HostBridge } from './host-bridge.js';
import type { HostEndpoint } from './host-endpoint.js';

export const HOST_RETRY_MS = [250, 500, 1000, 2000, 4000] as const;

/*
 * `onSidecarExit` 从前住在这里，现在住在 `vite-plugin-host.ts`。
 *
 * 它的唯一使用者一直是那个开发服务器插件——**这个文件里真正属于前端的是
 * `watchHostBridge`**。搬走买到两样：它不再随前端产物打包出去，以及这个文件不再被
 * 拖进 Vite 的配置依赖图（理由与实测写在 `vite-plugin-host.ts` 的 `HOST_DISCOVERY_PATH`
 * 上：配置依赖图里的任何一个文件变了，开发服务器就整个重启）。
 */

export async function watchHostBridge(options: {
  signal: AbortSignal;
  resolveEndpoint: () => Promise<HostEndpoint | undefined>;
  connect: (endpoint: HostEndpoint) => Promise<HostBridge>;
  onBridge: (bridge: HostBridge | undefined) => void;
  onError: (message: string) => void;
  pause?: (ms: number) => Promise<void>;
}): Promise<void> {
  const pause = options.pause ?? sleep;
  let attempt = 0;
  while (!options.signal.aborted) {
    const endpoint = await options.resolveEndpoint();
    if (options.signal.aborted) {
      return;
    }
    /*
     * **端点晚到不等于没有端点。**
     *
     * 打包后的 `.app` 里，WebView 从磁盘瞬间加载完，而 Rust 要等 sidecar 打印
     * hello 那一行（Node 启动三四百毫秒）才把端口与凭证注进来。此前这里 `return`，
     * 于是应用永远停在「未连接」，而 sidecar 一直好好跑着。
     *
     * 退避与"连上过又断了"共用同一条：两者都是"现在连不上，待会儿再试"。
     */
    if (endpoint === undefined) {
      await pause(backoffOf(attempt));
      attempt += 1;
      continue;
    }
    try {
      const bridge = await options.connect(endpoint);
      if (options.signal.aborted) {
        bridge.close();
        return;
      }
      attempt = 0;
      options.onBridge(bridge);
      await settle(bridge, options.signal);
      options.onBridge(undefined);
    } catch (error) {
      if (options.signal.aborted) {
        return;
      }
      options.onError(error instanceof Error ? error.message : String(error));
    }
    if (options.signal.aborted) {
      return;
    }
    await pause(backoffOf(attempt));
    attempt += 1;
  }
}

/** 第 n 次重试等多久。超出表尾就一直用最后那一档，不再往上加。 */
function backoffOf(attempt: number): number {
  return HOST_RETRY_MS[Math.min(attempt, HOST_RETRY_MS.length - 1)] ?? 4000;
}

function settle(bridge: HostBridge, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const onAbort = (): void => {
      signal.removeEventListener('abort', onAbort);
      bridge.close();
      resolve();
    };
    signal.addEventListener('abort', onAbort);
    void bridge.closed.then(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    });
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

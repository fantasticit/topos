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
  /**
   * 「现在去连」的信号源：订阅后返回退订函数。
   *
   * **退避是「不知道什么时候好，待会儿再试」；知道了就不该再睡。** 壳连上后台服务
   * 之后先注端口、再派一条就绪通报（`src-tauri/src/lib.rs` 的 `connect_and_report`）。
   * 只靠退避表的话，后台服务在第 4 s 就绪、页面要到第 7.75 s 才去连——白等约 3.7 s。
   */
  wake?: (listener: () => void) => () => void;
  /**
   * 这一轮没连上（没有端点，或连接失败）。连上后又断开的那一次不算——那是 `onBridge(undefined)`。
   * 断连横幅据它数「第几次」（`host-connection.ts`）。
   */
  onAttemptFailed?: () => void;
}): Promise<void> {
  const alarm = wakeAlarm(options.wake);
  try {
    await superviseLoop(options, alarm);
  } finally {
    alarm.stop();
  }
}

async function superviseLoop(
  options: Parameters<typeof watchHostBridge>[0],
  alarm: WakeAlarm,
): Promise<void> {
  const pause = (ms: number): Promise<boolean> => alarm.race((options.pause ?? sleep)(ms));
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
      options.onAttemptFailed?.();
      attempt = (await pause(backoffOf(attempt))) ? 0 : attempt + 1;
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
      options.onAttemptFailed?.();
    }
    if (options.signal.aborted) {
      return;
    }
    attempt = (await pause(backoffOf(attempt))) ? 0 : attempt + 1;
  }
}

interface WakeAlarm {
  /** 退避与唤醒谁先到。唤醒先到（或退避开始前就已到过）时兑现 `true`。 */
  race(sleeping: Promise<void>): Promise<boolean>;
  stop(): void;
}

/**
 * **唤醒不许丢在两次退避之间。** 壳的就绪通报可能恰好落在循环正在读端点、或正在
 * 连接的那一刻——那时没有退避可打断。于是先记一笔，下一次退避直接跳过。
 */
function wakeAlarm(subscribe: ((listener: () => void) => () => void) | undefined): WakeAlarm {
  let pending = false;
  let interrupt: (() => void) | undefined;
  const stop =
    subscribe?.(() => {
      pending = true;
      interrupt?.();
    }) ?? ((): void => undefined);
  return {
    race: async (sleeping) => {
      if (pending) {
        pending = false;
        return true;
      }
      const woken = new Promise<true>((resolve) => {
        interrupt = () => {
          resolve(true);
        };
      });
      const result = await Promise.race([sleeping.then(() => false), woken]);
      interrupt = undefined;
      pending = false;
      return result;
    },
    stop,
  };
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

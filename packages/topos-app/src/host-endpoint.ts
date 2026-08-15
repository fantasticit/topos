/**
 * 宿主入口凭证：Tauri 注入 window；Vite 开发服注入同一对全局量。
 * 界面只认这些内存值，不读盘、不读环境密钥。
 */
export interface HostEndpoint {
  readonly port: number;
  readonly token: string;
}

export interface HostGlobals {
  readonly __TOPOS_PORT?: number | undefined;
  readonly __TOPOS_TOKEN?: string | undefined;
}

export const HOST_DISCOVERY_PATH = '/__topos-host';

export function readHostEndpoint(globals: HostGlobals): HostEndpoint | undefined {
  const port = globals.__TOPOS_PORT;
  const token = globals.__TOPOS_TOKEN;
  if (typeof port !== 'number' || port <= 0 || typeof token !== 'string' || token.length === 0) {
    return undefined;
  }
  return { port, token };
}

export async function discoverHostEndpoint(
  globals: HostGlobals,
  fetchImpl: typeof fetch = fetch,
): Promise<HostEndpoint | undefined> {
  try {
    const response = await fetchImpl(HOST_DISCOVERY_PATH, { cache: 'no-store' });
    if (response.ok) {
      const body = (await response.json()) as { port?: unknown; token?: unknown };
      const discovered = readHostEndpoint({
        __TOPOS_PORT: typeof body.port === 'number' ? body.port : undefined,
        __TOPOS_TOKEN: typeof body.token === 'string' ? body.token : undefined,
      });
      if (discovered !== undefined) {
        return discovered;
      }
    }
  } catch {
    // Tauri 与无开发服时没有发现接口。
  }
  return readHostEndpoint(globals);
}

export function controlUrl(endpoint: HostEndpoint): string {
  return `ws://127.0.0.1:${endpoint.port}/control?token=${endpoint.token}`;
}

export function agentUrl(endpoint: HostEndpoint): string {
  return `ws://127.0.0.1:${endpoint.port}/agent?token=${endpoint.token}`;
}

declare global {
  interface Window {
    __TOPOS_PORT?: number;
    __TOPOS_TOKEN?: string;
  }
}

/** 宿主代发的有界请求；不暴露宿主环境、cookie jar 或任意网络客户端。 */
export interface PluginNetworkRequest {
  readonly url: string;
  readonly method?: 'GET' | 'POST';
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal | undefined;
}
export interface PluginNetworkResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly bytes: Uint8Array;
}
export interface PluginNetworkAccess {
  fetch(request: PluginNetworkRequest): Promise<PluginNetworkResponse>;
}
export interface PluginSecretAccess {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}
export class PluginPortError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PluginPortError';
  }
}

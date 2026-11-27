import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { DownloadSnapshot } from '../model/system-types.js';

export interface SystemPort {
  request<T>(method: string, params?: Record<string, unknown>): Promise<T>;
  download(snapshot: DownloadSnapshot): Promise<void>;
}
/** 只下载宿主已冻结的字节；不向宿主传渲染层自选路径。 */
export async function downloadSnapshot(
  snapshot: DownloadSnapshot,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const bytes = new TextEncoder().encode(snapshot.text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const actual = Array.from(new Uint8Array(digest), (value) =>
    value.toString(16).padStart(2, '0'),
  ).join('');
  if (actual !== snapshot.sha256) {
    throw new Error('导出内容与预览不一致，请重新读取后导出。');
  }
  signal?.throwIfAborted();
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = snapshot.fileName;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
const ports = new WeakMap<HostBridge, SystemPort>();
export function createSystemPort(bridge: HostBridge): SystemPort {
  const existing = ports.get(bridge);
  if (existing) {
    return existing;
  }
  const disconnected = new AbortController();
  void bridge.closed?.then(
    () => disconnected.abort(),
    () => disconnected.abort(),
  );
  const port: SystemPort = {
    request: async <T>(method: string, params?: Record<string, unknown>) =>
      (await bridge.call(method, params)) as T,
    download: (snapshot) => downloadSnapshot(snapshot, disconnected.signal),
  };
  ports.set(bridge, port);
  return port;
}

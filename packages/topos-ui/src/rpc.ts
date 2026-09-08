export interface HostBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

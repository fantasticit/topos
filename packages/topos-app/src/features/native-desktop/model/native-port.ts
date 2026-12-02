export type NativeCall = (method: string, params?: Record<string, unknown>) => Promise<unknown>;
export interface ResourcePolicy {
  revision: number;
  maxConcurrentCommands: number | null;
  priority: 'normal' | 'low' | 'lowest';
  capToolchainThreads: boolean;
}
export interface ProcessEntry {
  opaqueRef: string;
  pid: number;
  displayName?: string;
  cpuPercent: number | null;
  rssBytes: number | null;
  processCount: number;
  canTerminate: boolean;
}
export interface ProcessSnapshot {
  state: string;
  revision: number;
  entries: ProcessEntry[];
  stale?: boolean;
}

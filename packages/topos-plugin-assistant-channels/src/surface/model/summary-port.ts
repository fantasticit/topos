/** 浏览器仅持有摘要策略的公开投影，不读取游标或运行正文。 */
export interface SummaryPolicyView {
  id: string;
  revision: number;
  workspaceId: string;
  bindingId: string;
  enabled: boolean;
  events: ('completed' | 'failed')[];
  issue?: 'target-unavailable' | 'terminal-read-failed' | 'persistence-failed';
}
export interface SummaryDraft {
  id: string;
  expectedRevision: number;
  workspaceId: string;
  bindingId: string;
  enabled: boolean;
  events: ('completed' | 'failed')[];
}
export interface SummaryPort {
  load(): Promise<{ policies: SummaryPolicyView[]; available: boolean }>;
  save(draft: SummaryDraft): Promise<unknown>;
  remove(id: string, expectedRevision: number): Promise<unknown>;
}

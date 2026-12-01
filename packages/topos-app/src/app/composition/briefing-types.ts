export interface BriefingItem {
  ref: string;
  workspaceId: string;
  sessionId: string;
  kind: 'working' | 'decision' | 'delivered' | 'failed';
  title: string;
  text?: string;
  seq: number;
  at: number | null;
}
export interface BriefingResult {
  workspaceId: string;
  revision: string;
  items: BriefingItem[];
  generatedAt: number;
}
export interface BriefingSnapshot {
  workspaceId: string;
  revision: string;
  items: BriefingItem[];
  modelReady: boolean;
  modelError?: string;
  previous: BriefingResult | null;
  stale?: boolean;
  issues: unknown[];
  truncated: boolean;
  total: number;
  scanned: number;
}

export interface BriefingState {
  scope: string;
  source?: BriefingSnapshot | undefined;
  result?: BriefingResult | undefined;
  loading: boolean;
  error?: string | undefined;
}

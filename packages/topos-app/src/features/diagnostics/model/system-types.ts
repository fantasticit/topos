export interface UsageTokens {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}
export interface UsageHistoryRow {
  workspaceId: string;
  sessionId: string;
  runId: string;
  settledAt: number | null;
  title?: string | undefined;
  model: string | null;
  source: { key: string | null; title: string | null };
  tokens: UsageTokens | null;
  requests: number | null;
}
export interface UsagePage {
  history?: {
    coverage: { basis: 'retained-events'; unknownRuns: number; unknownDates: number };
    days: {
      day: string;
      unknownRuns: number;
      models: {
        model: string | null;
        sourceKey: string | null;
        sourceTitle?: string | undefined;
        tokens: UsageTokens;
      }[];
    }[];
    streak: { current: number; longest: number };
  };
  snapshotId: string;
  generatedAt: number;
  rows: UsageHistoryRow[];
  nextCursor: string | null;
  totals: UsageTokens;
  cacheHitRate: number | null;
  issues: { code: string; count: number }[];
}
export interface AboutInfo {
  appVersion: string | null;
  hostVersion: string;
  platform: string;
  architecture: string;
}
export interface ComponentInfo {
  key: string;
  title: string;
  version: string | null;
  status: string;
  source: string;
}
export interface LicenseInfo {
  key: string;
  title: string;
  licenseId?: string;
  sourceLabel: string;
  text: string;
}
export interface DiagnosticPreview {
  snapshotId: string;
  expiresAt: number;
  bytes: number;
  sha256: string;
  payload: {
    entries: unknown[];
    issues: { sourceKey: string; code: string }[];
    [key: string]: unknown;
  };
}
export interface LogPolicy {
  desired: { debugEnabled: boolean; prepareAfterCrash: boolean };
  effective: { debugEnabled: boolean; prepareAfterCrash: boolean };
  capabilities: { crashObservation: string };
}
export interface LogLocations {
  locations: { key: string; path: string | null; available: boolean; rotation: string }[];
  unavailable: string[];
}
export interface ShareDraft {
  revision: number;
  workspaceId: string;
  sessionId: string;
  access: 'read-only';
  validityDays: 1 | 7;
  includeResultRefs: string[];
}
export interface ExternalDrafts {
  remote: { revision: number; selectedSourceKeys: string[] };
  shared: { revision: number; drafts: ShareDraft[] };
  invalidSourceKeys: string[];
  issues: unknown[];
}
export interface TaskChoice {
  workspaceId: string;
  sessionId: string;
  title?: string | undefined;
}
export interface UpdatePreparation {
  revision: number;
  schedule: 'none' | 'when-idle';
  status: string;
  blockers: string[];
  candidate: { candidateId: string; sha256: string; bytes: number } | null;
}
export interface DownloadSnapshot {
  fileName: string;
  text: string;
  sha256: string;
}

export interface SystemPort {
  request<T>(method: string, params?: Record<string, unknown>): Promise<T>;
  download(snapshot: DownloadSnapshot): Promise<void>;
}

export const SESSION_PHASES = ['idle', 'running', 'queued', 'needs-input', 'error'] as const;
export type SessionPhase = (typeof SESSION_PHASES)[number];

export const SANDBOX_OPTIONS = ['read-only', 'workspace-write'] as const;
export type SandboxOption = (typeof SANDBOX_OPTIONS)[number];

export const DEFAULT_USER_ID = 'local';
export const DEFAULT_MAX_CONCURRENT_RUNS = 4;
export const DEFAULT_MAX_SUBPROCESSES = 8;
export const TOKEN_HEADER = 'x-topos-token';
export const TOKEN_QUERY = 'token';

export interface HostSession {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly run?: { readonly runId: string; readonly lastSeq: number } | undefined;
  readonly phase: SessionPhase;
}

export type AgentEnvelope =
  | { readonly type: 'attach'; readonly sessionId: string; readonly fromSeq?: number }
  | { readonly type: 'detach'; readonly sessionId: string }
  | { readonly type: 'frame'; readonly sessionId: string; readonly frame: unknown }
  | {
      readonly type: 'status';
      readonly sessionId: string;
      readonly phase: SessionPhase;
      readonly reason?: string;
    };

export interface ModelProfile {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly fillUsage: readonly string[];
  readonly contextWindow?: number | undefined;
  readonly usageScope?: 'cache-included' | 'cache-excluded' | undefined;
}

export interface ModelDoc {
  readonly currentId: string | null;
  readonly profiles: readonly ModelProfile[];
  readonly secrets: Readonly<Record<string, string>>;
}

export interface ListedModelProfile {
  readonly id: string;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly fillUsage: readonly string[];
  readonly apiKeySet: boolean;
  readonly contextWindow?: number | undefined;
  readonly usageScope?: 'cache-included' | 'cache-excluded' | undefined;
}

export interface SessionLockRecord {
  readonly sessionId: string;
  readonly owner: 'desktop-host';
  readonly pid: number;
  readonly acquiredAt: string;
}

export interface JsonRpcRequest {
  readonly jsonrpc: '2.0';
  readonly id: string | number;
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcSuccess {
  readonly jsonrpc: '2.0';
  readonly id: string | number;
  readonly result: unknown;
}

export interface JsonRpcFailure {
  readonly jsonrpc: '2.0';
  readonly id: string | number | null;
  readonly error: { readonly code: number; readonly message: string; readonly data?: unknown };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure;

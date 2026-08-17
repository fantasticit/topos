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
  | {
      readonly type: 'frame';
      readonly sessionId: string;
      readonly frame: unknown;
      /**
       * 这一帧是**历史回放**，不是刚发生的事。
       *
       * 界面据此决定要不要把一条 `request` 帧当成"还等着人作答"。它自己判不出来：
       * 一条刚建好的会话与一条早就结束的会话，相位都是 `idle`，而按相位猜的那一版
       * 把**活着的**提问当历史丢掉了（实测：新建会话后的第一个审批请求不显示）。
       *
       * 只有宿主知道这件事——回放由它发起（`replayHistoryInto`），而停着的那些槽
       * 也在它手里（`RequestHub`）。
       */
      readonly replay?: boolean;
    }
  | {
      readonly type: 'status';
      readonly sessionId: string;
      readonly phase: SessionPhase;
      readonly reason?: string;
    };

/**
 * 模型档案的类型**原样取自 core**，本包不另抄一份。
 *
 * 抄一份的下场是两边各加一个字段、且加的不是同一个：桌面端配好的档案在命令行里
 * 少一半，而两边的类型都"看起来对"。
 */
export type { ListedModelProfile, ModelProfile } from '@topos/core';
export type { ModelProfileDoc as ModelDoc } from '@topos/core';

export interface SessionLockRecord {
  readonly sessionId: string;
  readonly owner: 'desktop-host';
  readonly pid: number;
  /**
   * **哪一次进程**持有它（`ToposHost.lifecycleId`）。
   *
   * 只记 pid 不够用，两处会出事：一是强制接管改了锁文件却不通知原持有者，
   * 原持有者一收场就照着自己的名册把别人那把删了；二是 pid 会被系统回收，
   * 顶着旧号的无关进程会把上一次开机留下的锁当自己的删掉。
   *
   * 旧锁文件没有这个字段（`undefined`）——那种锁交还时一律不动，宁可留一把
   * 死锁让下次启动按存活性接管，也不要删掉一把可能是别人的。
   */
  readonly holder?: string;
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

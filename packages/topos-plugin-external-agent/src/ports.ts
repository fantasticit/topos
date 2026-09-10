export interface ProcessExit {
  readonly code: number | null;
  readonly signal?: string;
  readonly error?: string;
}

export interface DuplexProcess {
  readonly exited: Promise<ProcessExit>;
  write(data: string): Promise<void>;
  end(): void;
  /** 必须终止所属进程树，包括已退出父进程留下的后代。 */
  stop(): Promise<void>;
}

export interface ProcessLaunch {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  /** 完整环境由组合根提供，不从模型配置构造。 */
  readonly env: Readonly<Record<string, string>>;
  readonly stdout: (bytes: Uint8Array) => void;
  readonly stderr: (bytes: Uint8Array) => void;
}

/** 插件专用双向端口，与一次性 ProcessRunner 各自保持独立。 */
export interface ProcessSupervisor {
  launch(options: ProcessLaunch): Promise<DuplexProcess>;
  dispose(): Promise<void>;
}

export type ExternalProvider = 'codex' | 'claude' | 'gemini';
export interface AgentProfile {
  readonly id: string;
  readonly name: string;
  readonly provider: ExternalProvider;
  readonly enabled: boolean;
  readonly command: string;
  readonly model?: string;
}

export type ProviderEvent =
  | { readonly kind: 'session'; readonly sessionId: string }
  | {
      readonly kind: 'text';
      readonly text: string;
      readonly messageId?: string;
      readonly done?: boolean;
    }
  | { readonly kind: 'observation'; readonly data: unknown }
  | { readonly kind: 'error'; readonly message: string }
  | { readonly kind: 'terminal'; readonly status: 'completed' | 'failed' | 'cancelled' };

export interface ProviderTurn {
  readonly profile: AgentProfile;
  readonly cwd: string;
  readonly prompt: string;
  readonly sessionId?: string;
  readonly signal: AbortSignal;
  readonly emit: (event: ProviderEvent) => Promise<void>;
}

export interface ProviderUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheWriteInputTokens: number;
}

export interface ProviderResult {
  readonly usage?: ProviderUsage;
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly sessionId?: string;
  readonly error?: string;
}

export interface ProviderAdapter {
  run(turn: ProviderTurn): Promise<ProviderResult>;
}

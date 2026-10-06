import type { PluginDataScopeHandle } from './data-scope.js';
import type { PluginIdentity } from './index.js';

/** 长活子进程的终局；错误与退出码保持互斥但兼容异常启动。 */
export interface ProcessExit {
  readonly code: number | null;
  readonly signal?: string;
  readonly error?: string;
}

/**
 * 由组合根监管的双向长进程句柄。
 *
 * 它与 core 的一次性 `ProcessRunner` 不同：调用方可以持续写入、等待退出，并在作用域
 * 结束时回收完整进程树。接口不含任何消费插件身份或协议字段。
 */
export interface DuplexProcess {
  readonly exited: Promise<ProcessExit>;
  write(data: string): Promise<void>;
  end(): void;
  /** 必须终止所属进程树，包括已退出父进程留下的后代。 */
  stop(): Promise<void>;
}

/** 组合根已经裁决过的长进程启动参数。 */
export interface ProcessLaunch {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  /** 完整环境由组合根提供，不从模型配置构造。 */
  readonly env: Readonly<Record<string, string>>;
  readonly stdout: (bytes: Uint8Array) => void;
  readonly stderr: (bytes: Uint8Array) => void;
}

/** Node 插件共享的身份无关长进程监管能力。 */
export interface ProcessSupervisor {
  launch(options: ProcessLaunch): Promise<DuplexProcess>;
  dispose(): Promise<void>;
}

/** 插件可见的声明式启动请求；不携带 executable path、cwd 实值或环境值。 */
export interface PluginProcessLaunch {
  readonly requestId: string;
  readonly executableId: string;
  readonly args: readonly string[];
  readonly inheritEnvKeys: readonly string[];
  readonly cwdKind: 'user-home' | 'workspace' | 'plugin-data' | 'user-selected';
  readonly network: boolean;
  readonly gui: boolean;
  readonly signals: readonly ('terminate' | 'interrupt' | 'kill')[];
  readonly readyDeadlineMs: number;
  readonly health: 'none' | 'process' | 'owner-probe';
  readonly restart: { readonly maxAttempts: number; readonly windowMs: number };
  readonly stdout: (bytes: Uint8Array) => void;
  readonly stderr: (bytes: Uint8Array) => void;
}

/**
 * 单个插件作用域内可见的长进程能力。
 *
 * 插件不能关闭组合根共享的监督器；平台会在插件停用、重载或宿主收场时回收该作用域
 * 启动的全部句柄。
 */
export interface PluginProcessAccess {
  launch(options: PluginProcessLaunch): Promise<DuplexProcess>;
}

/** 组合根按 exact owner 与既有 data-scope lease 签发声明式进程端口。 */
export interface PluginProcessAccessProvider {
  access(plugin: PluginIdentity, scope: PluginDataScopeHandle): PluginProcessAccess;
}

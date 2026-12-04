import type { PluginDataScopeHandle } from './data-scope.js';
import type { PluginIdentity } from './index.js';

declare const workspaceCwdReferenceBrand: unique symbol;

/** 只由组合根签发并以对象身份校验；插件不能自行构造路径或可复用令牌。 */
export interface PluginProcessWorkspaceCwdReference {
  readonly kind: 'workspace';
  readonly [workspaceCwdReferenceBrand]: true;
}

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
  /** 仅观测使用；终止仍通过登记的监督句柄。 */
  readonly pid?: number;
  readonly exited: Promise<ProcessExit>;
  write(data: string): Promise<void>;
  end(): void;
  resize?(columns: number, rows: number): void;
  interrupt?(): void;
  /** 必须终止所属进程树，包括已退出父进程留下的后代。 */
  stop(): Promise<void>;
}

/** 组合根已经裁决过的长进程启动参数。 */
export interface ProcessLaunch {
  readonly pty?: { readonly columns: number; readonly rows: number } | undefined;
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

/**
 * 插件可见的声明式启动请求；不携带 executable path 与 cwd 实值。环境值只有插件自己给出的
 * 字面量一类（`literalEnv`），键须落在清单、部署上限与授权的 `env.literalKeys` 里。
 */
export interface PluginProcessLaunch {
  readonly pty?: { readonly columns: number; readonly rows: number } | undefined;
  readonly requestId: string;
  readonly executableId: string;
  readonly args: readonly string[];
  readonly inheritEnvKeys: readonly string[];
  /** 插件给定的非机密环境值；同名时盖过继承来的那一份。 */
  readonly literalEnv?: Readonly<Record<string, string>> | undefined;
  readonly cwdKind: 'user-home' | 'workspace' | 'plugin-data' | 'user-selected';
  readonly cwdReference?: PluginProcessWorkspaceCwdReference | undefined;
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
  /** 仅 invocation/run scope 且组合根能解析当前工作区时存在。 */
  readonly workspaceCwd?: PluginProcessWorkspaceCwdReference | undefined;
  launch(options: PluginProcessLaunch): Promise<DuplexProcess>;
}

/** 组合根按 exact owner 与既有 data-scope lease 签发声明式进程端口。 */
export interface PluginProcessAccessProvider {
  access(plugin: PluginIdentity, scope: PluginDataScopeHandle): PluginProcessAccess;
}

/** 组合根预先绑定 exact owner；插件只能为单次运行附着一个经平台复核的工作目录。 */
export interface PluginProcessRunAttachmentProvider {
  open(input: { readonly runId: string; readonly workspaceRoot: string }): Promise<{
    readonly processes: PluginProcessAccess;
    close(): Promise<void>;
  }>;
}

/** 组合根按当前 data-scope 的 exact owner 绑定运行附件；插件不得自行指定别的 owner。 */
export interface PluginProcessRunAttachmentFactory {
  forPlugin(plugin: PluginIdentity): PluginProcessRunAttachmentProvider;
}

/** run scope 中声明式进程附件的通用平台能力键。 */
export const PLUGIN_PROCESS_RUN_ATTACHMENTS_CAPABILITY = 'process.run-attachments';

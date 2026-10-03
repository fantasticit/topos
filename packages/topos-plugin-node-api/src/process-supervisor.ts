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

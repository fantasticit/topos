import type { ProcessContext } from '@topos/core';

export interface PluginDiagnosticContext {
  readonly runtime: ProcessContext;
  readonly userId: string;
  readonly workspaceId: string;
}

export interface PluginDiagnosticResult {
  readonly title: string;
  readonly status: 'ok' | 'warning' | 'failed';
  readonly detail: string;
  readonly metadata?: Readonly<Record<string, string | number | boolean>> | undefined;
}

export interface PluginDiagnosticContribution extends PluginSafeDiagnosticContribution {
  probe(context: PluginDiagnosticContext): PluginDiagnosticResult | Promise<PluginDiagnosticResult>;
}

/** 仅包含可离线收集的数值事实，不承载会话正文、路径或凭据。 */
export interface PluginSafeDiagnosticEntry {
  readonly at: number | null;
  readonly level: 'info' | 'warning' | 'error';
  readonly code: 'summary' | 'unavailable' | 'run-settled' | 'run-unsettled';
  readonly fields: Readonly<
    Partial<
      Record<
        | 'count'
        | 'durationMs'
        | 'inputTokens'
        | 'outputTokens'
        | 'cacheReadTokens'
        | 'cacheWriteTokens',
        number
      >
    >
  >;
}

export interface PluginDiagnosticCollectionContext extends Omit<
  PluginDiagnosticContext,
  'workspaceId'
> {
  readonly workspaceId?: string;
  /** 本次允许的源读取字节总量；包括索引校验，收集器必须遵守。 */
  readonly maxReadBytes?: number;
  readonly signal: AbortSignal;
  readonly run?: {
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly runId: string;
  };
}

export interface PluginComponentVersion {
  readonly key: string;
  readonly title: string;
  readonly version: string | null;
  readonly status: 'available' | 'missing' | 'unreadable' | 'timed-out';
}

export interface PluginLicenseEntry {
  readonly key: string;
  readonly title: string;
  readonly licenseId?: string;
  readonly sourceLabel: string;
  readonly text: string;
}

/** 旧probe保持原语义；只有显式声明离线的收集器才能进入本地报告。
 * 收集器必须按用户/工作区核对归属，单来源读取至多8 MiB，只返回安全投影。
 * 不读取会话正文或凭据，不触发网络、自检或写入；关闭时响应signal。
 */
export interface PluginSafeDiagnosticContribution {
  readonly title?: string;
  readonly offline?: true;
  collect?(
    context: PluginDiagnosticCollectionContext,
  ): Promise<readonly PluginSafeDiagnosticEntry[]>;
  components?(
    context: PluginDiagnosticCollectionContext,
  ): Promise<readonly PluginComponentVersion[]>;
  licenses?(context: PluginDiagnosticCollectionContext): Promise<readonly PluginLicenseEntry[]>;
}

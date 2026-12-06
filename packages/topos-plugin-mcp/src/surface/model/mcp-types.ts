import type { McpOAuthView } from '@/oauth-flow.js';
import { type McpToolLoading } from '@/types.js';

export type { McpOAuthPhase, McpOAuthView } from '@/oauth-flow.js';

export interface McpSecretSummary {
  readonly configured: true;
  readonly source: 'environment' | 'stored';
  readonly name?: string | undefined;
}

export interface McpConfiguredSummary {
  readonly configured: true;
}

export interface McpSequenceSummary extends McpConfiguredSummary {
  readonly count: number;
}

export interface McpStdioRow extends McpServerBase {
  readonly transport: 'stdio';
  readonly command: string;
  readonly args?: McpSequenceSummary | undefined;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, McpSecretSummary>> | undefined;
}

export interface McpHttpRow extends McpServerBase {
  readonly transport: 'streamable-http';
  readonly url: McpConfiguredSummary;
  readonly bearer?: McpSecretSummary | undefined;
  readonly headers?: Readonly<Record<string, McpSecretSummary>> | undefined;
  readonly allowInsecureHttp?: boolean | undefined;
}

export type McpServerRow = McpStdioRow | McpHttpRow;

export interface McpListing {
  readonly version: 1;
  readonly servers: readonly McpServerRow[];
  /** 各服务器最近一次连接诊断（连接测试或运行时失败），只在读取清单时带回。 */
  readonly statuses?: Readonly<Record<string, McpTestResult>> | undefined;
  /** 声明了 OAuth 的远程服务器的授权状态；没有这一项的服务器不接 OAuth。 */
  readonly oauth?: Readonly<Record<string, McpOAuthView>> | undefined;
}

export interface McpTestResult {
  readonly ok: boolean;
  readonly servers: readonly {
    readonly id: string;
    readonly tools: readonly string[];
    readonly protocolVersion?: string;
  }[];
  readonly diagnostics: readonly {
    readonly serverId: string;
    readonly phase: string;
    readonly message: string;
  }[];
  readonly tools: readonly McpTestTool[];
}

export interface McpActivationResult {
  readonly test: McpTestResult;
  readonly config: McpListing;
}

export interface McpTestTool {
  readonly name: string;
  readonly description?: string | undefined;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface McpServerBase {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly toolApproval: 'ask' | 'trusted';
  /** 缺席按 deferred 理解；保存时不带这一格即保留已存值。 */
  readonly toolLoading?: McpToolLoading | undefined;
  readonly connectTimeoutMs?: number | undefined;
  readonly callTimeoutMs?: number | undefined;
}

export interface McpServiceRequirement {
  readonly serverId: string;
  readonly name: string;
  readonly toolPatterns: readonly string[];
}

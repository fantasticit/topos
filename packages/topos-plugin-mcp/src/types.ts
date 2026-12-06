export const MCP_CONFIG_KEY = 'topos.mcp';
export const MCP_CONFIG_VERSION = 1;

export type McpToolApproval = 'ask' | 'trusted';

/**
 * 工具进模型工具表的方式。
 *
 * `eager`：每件远程工具一件工具，带全文描述与入参。
 * `deferred`（缺省；旧配置没有这一格按它读）：整台服务器折成一件入口工具 `mcp_<id>`，
 * 工具表里只占一张名字索引，描述与入参由模型按需取（见 `gateway.ts`）。
 */
export type McpToolLoading = 'eager' | 'deferred';

/**
 * 工具加载的缺省值。**唯一一处**：宿主（`config.ts`）与界面（`surface/model`）都从这里取。
 * 本文件不 import 任何模块，界面那一侧因此引得动它。
 */
export const DEFAULT_MCP_TOOL_LOADING: McpToolLoading = 'deferred';

export interface McpEnvironmentSecret {
  readonly source: 'env';
  readonly name: string;
}

export interface McpLiteralSecret {
  readonly source: 'literal';
  readonly value: string;
}

export type McpSecretValue = McpEnvironmentSecret | McpLiteralSecret;

export interface McpServerCommon {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly toolApproval: McpToolApproval;
  readonly toolLoading?: McpToolLoading | undefined;
  readonly connectTimeoutMs?: number | undefined;
  readonly callTimeoutMs?: number | undefined;
}

export interface McpStdioServerConfig extends McpServerCommon {
  readonly transport: 'stdio';
  readonly command: string;
  readonly args?: readonly string[] | undefined;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, McpSecretValue>> | undefined;
}

export interface McpHttpServerConfig extends McpServerCommon {
  readonly transport: 'streamable-http';
  readonly url: string;
  readonly bearer?: McpSecretValue | undefined;
  readonly headers?: Readonly<Record<string, McpSecretValue>> | undefined;
  readonly allowInsecureHttp?: boolean | undefined;
  /**
   * 这台服务器只提供已弃用的 HTTP+SSE 传输（GET 打开事件流、POST 发消息）。来自导入
   * `type: "sse"` 的配置；编辑时保留，不经界面切换。
   */
  readonly legacySse?: boolean | undefined;
}

export type McpServerConfig = McpStdioServerConfig | McpHttpServerConfig;

export interface McpConfigDoc {
  readonly version: 1;
  readonly servers: readonly McpServerConfig[];
}

export type SecretPatch =
  | { readonly operation: 'preserve' }
  | { readonly operation: 'delete' }
  | { readonly operation: 'replace'; readonly value: McpSecretValue };

interface McpServerDraftCommon {
  readonly id: string;
  readonly name: string;
  readonly toolApproval: McpToolApproval;
  /** 省略表示保留已存值（新增时按缺省 deferred）。 */
  readonly toolLoading?: McpToolLoading | undefined;
  readonly connectTimeoutMs?: number | undefined;
  readonly callTimeoutMs?: number | undefined;
}

export interface McpStdioServerDraft extends McpServerDraftCommon {
  readonly transport: 'stdio';
  readonly command: string;
  readonly args?: readonly string[] | undefined;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, SecretPatch>> | undefined;
}

export interface McpHttpServerDraft extends McpServerDraftCommon {
  readonly transport: 'streamable-http';
  /** 更新时省略表示保留已存 URL；新增或切换传输时仍必须提供。 */
  readonly url?: string | undefined;
  readonly bearer?: SecretPatch | undefined;
  readonly headers?: Readonly<Record<string, SecretPatch>> | undefined;
  readonly allowInsecureHttp?: boolean | undefined;
}

export type McpServerDraft = McpStdioServerDraft | McpHttpServerDraft;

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

export interface McpRedactedStdioServer extends Omit<McpStdioServerConfig, 'args' | 'env'> {
  readonly args?: McpSequenceSummary | undefined;
  readonly env?: Readonly<Record<string, McpSecretSummary>> | undefined;
}

export interface McpRedactedHttpServer extends Omit<
  McpHttpServerConfig,
  'bearer' | 'headers' | 'url'
> {
  readonly url: McpConfiguredSummary;
  readonly bearer?: McpSecretSummary | undefined;
  readonly headers?: Readonly<Record<string, McpSecretSummary>> | undefined;
}

export type McpRedactedServer = McpRedactedStdioServer | McpRedactedHttpServer;

export interface McpRedactedConfigDoc {
  readonly version: 1;
  readonly servers: readonly McpRedactedServer[];
}

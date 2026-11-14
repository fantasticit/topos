import type { McpClientFactoryOptions, McpClientSession } from '../index.js';
import type { McpServerConfig, McpServerDraft } from '../index.js';

export interface McpConnectorStep {
  readonly id: string;
  readonly title: string;
  readonly message: string;
  readonly actionLabel?: string;
  readonly qr?: boolean;
}
export interface McpConnectorField {
  readonly key: string;
  readonly label: string;
  readonly secret?: boolean;
  readonly placeholder?: string;
  readonly description?: string;
}
export type McpConnectorSetupView =
  | { readonly kind: 'oauth'; readonly introduction: string }
  | {
      readonly kind: 'flow';
      readonly introduction: string;
      readonly steps: readonly McpConnectorStep[];
    }
  | {
      readonly kind: 'credentials';
      readonly introduction: string;
      readonly fields: readonly [McpConnectorField, ...McpConnectorField[]];
    };
/** 可序列化的目录与接入视图；页面不识别任何提供方标识。 */
export interface McpConnectorDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly icon?: string;
  readonly serverIds: readonly string[];
  readonly listed?: boolean;
  readonly setup: McpConnectorSetupView;
}
export interface McpConnectorSetupState {
  readonly id: string;
  readonly phase: string;
  readonly url?: string;
  readonly error?: string;
  readonly account?: string;
}
export interface McpConnectorSetup {
  start(): Promise<McpConnectorSetupState>;
  status(): McpConnectorSetupState | undefined;
  cancel(id: string): Promise<void>;
  stop(): void;
}
export type SaveMcpConnector = (
  draft: McpServerDraft,
  signal: AbortSignal,
  commit: () => void,
) => Promise<void>;
/** 提供方实现由组合根注册。存储提交、审批与授权撤销的并发控制仍属于宿主。 */
export interface McpConnectorProvider {
  readonly definition: McpConnectorDefinition;
  readonly commands: readonly string[];
  readonly createDraft?: (fields: Record<string, unknown>) => McpServerDraft;
  readonly resolve?: (server: McpServerConfig, root: string, clientName: string) => McpServerConfig;
  readonly read?: (
    config: McpServerConfig,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  readonly preflight?: (server: McpServerConfig, options: McpClientFactoryOptions) => Promise<void>;
  readonly openClient?: (
    root: string,
    server: McpServerConfig,
    options: McpClientFactoryOptions,
  ) => Promise<McpClientSession>;
  readonly cleanup?: (root: string, server: McpServerConfig) => Promise<void>;
  readonly createSetup?: (root: string, save: SaveMcpConnector) => McpConnectorSetup;
}

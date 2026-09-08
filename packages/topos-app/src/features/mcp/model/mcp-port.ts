import {
  type McpActivationResult,
  type McpListing,
  type McpTestResult,
} from '@/features/mcp/model/mcp-types.js';

export interface FeishuSetupState {
  id: string;
  phase:
    'installing' | 'creating-app' | 'authorizing' | 'checking' | 'ready' | 'failed' | 'cancelled';
  url?: string;
  error?: string;
  account?: string;
}
export type TencentMeetingSetupState = Omit<FeishuSetupState, 'phase'> & {
  phase: Exclude<FeishuSetupState['phase'], 'creating-app'>;
};
export interface McpPort {
  readonly connectTencentMeeting?: () => Promise<TencentMeetingSetupState>;
  readonly tencentMeetingStatus?: () => Promise<TencentMeetingSetupState | null>;
  readonly cancelTencentMeeting?: (id: string) => Promise<unknown>;

  readonly connectFeishu?: () => Promise<FeishuSetupState>;
  readonly feishuStatus?: () => Promise<FeishuSetupState | null>;
  readonly cancelFeishu?: (id: string) => Promise<unknown>;

  readonly configureManaged?: (
    provider: 'canva' | 'feishu' | 'notion',
    fields: Record<string, unknown>,
  ) => Promise<unknown>;
  readonly load: () => Promise<McpListing>;
  readonly upsert: (server: Record<string, unknown>) => Promise<McpListing>;
  readonly remove: (id: string) => Promise<McpListing>;
  readonly setEnabled: (id: string, enabled: boolean) => Promise<McpListing>;
  readonly test: (id: string) => Promise<McpTestResult>;
  readonly activate: (id: string) => Promise<McpActivationResult>;
  readonly import: (
    document: unknown,
    replace: boolean,
  ) => Promise<{
    readonly config: McpListing;
    readonly errors: readonly { id: string; message: string }[];
  }>;
}

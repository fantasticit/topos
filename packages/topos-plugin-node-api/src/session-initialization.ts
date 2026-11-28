import type { PluginSessionPresentation } from '@topos/plugin-contract';
/** 会话身份、静态开场消息与通用目录读取能力；未实现时调用方保留普通会话路径。 */
export interface PluginSessionInitializationAccess {
  initializeSession?(
    sessionId: string,
    workspaceId: string,
    input: {
      presentation: PluginSessionPresentation;
      greeting?: string | undefined;
    },
  ): Promise<void>;
  sessionSummary?(
    workspaceId: string,
    sessionId: string,
  ): Promise<{ text?: string | undefined; at?: number | undefined }>;
  listTools?(workspaceId: string): Promise<
    readonly {
      id: string;
      name: string;
      available: boolean;
      toolNames?: readonly string[] | undefined;
    }[]
  >;
}

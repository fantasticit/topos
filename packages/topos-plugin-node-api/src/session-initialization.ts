import type { PluginSessionPresentation } from '@topos/plugin-contract';
/** 会话身份、静态开场消息与通用目录读取能力；未实现时调用方保留普通会话路径。 */
export interface PluginSessionInitializationAccess {
  /** 恢复调用方拥有的持续会话；缺少磁盘记录返回 false，由所有者决定重建。 */
  restoreSession?(sessionId: string, workspaceId: string): Promise<boolean>;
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
      unavailableReason?: string | undefined;
      toolNames?: readonly string[] | undefined;
    }[]
  >;
}

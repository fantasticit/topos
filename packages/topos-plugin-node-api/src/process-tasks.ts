import type { PluginProcessAccess } from './process-supervisor.js';

/** 组合根按工作区标识签发执行附件，不接受插件给出的本机路径。 */
export interface PluginProcessTaskAccess {
  open(input: { workspaceId: string; operationId: string }): Promise<{
    readonly processes: PluginProcessAccess;
    close(): Promise<void>;
  }>;
}

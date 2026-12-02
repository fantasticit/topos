import { createNodeProcessSupervisor as createPlatformNodeProcessSupervisor } from '@topos/plugin-node-api/node';

import { resolveProgram } from './program.js';

/** 迁移期适配器：外部 Agent 只补充自身 CLI 的发现策略，进程实现由平台包持有。 */
export function createNodeProcessSupervisor() {
  return createPlatformNodeProcessSupervisor({ resolveProgram });
}

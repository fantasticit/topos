import type { ProcessSupervisor } from '@topos/plugin-node-api';
import {
  createNodeProcessSupervisor as createPlatformNodeProcessSupervisor,
  launcherEnvironment,
} from '@topos/plugin-node-api/node';

import { resolveProgram } from './program.js';

/**
 * 迁移期适配器：外部 Agent 只补充自身 CLI 的发现策略，进程实现由平台包持有。找到的入口所在
 * 目录不在 `PATH` 上时前置进去：`#!/usr/bin/env node` 一类入口要靠同目录的解释器。
 */
export function createNodeProcessSupervisor(): ProcessSupervisor {
  const platform = createPlatformNodeProcessSupervisor({ resolveProgram });
  return {
    async launch(options) {
      const command = await resolveProgram(options.command, options.env);
      return platform.launch({
        ...options,
        command,
        env: launcherEnvironment(command, options.env),
      });
    },
    dispose: () => platform.dispose(),
  };
}

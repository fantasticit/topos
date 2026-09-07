import {
  automationCommand as run,
  type AutomationCommandInput,
} from '@topos/plugin-automation/node/cli-command';
import { automationSchedulerStatusFor } from './automation-scheduler.js';
import { openProcess } from './runtime.js';
import { resolveHome, resolveSettings } from './settings.js';
import type { CliIo } from '../cli.js';
import type { EnvTable } from './config.js';
export type { AutomationCommandInput } from '@topos/plugin-automation/node/cli-command';
/** 命令行组合根只注入进程、配置和标准输入输出。 */
export function automationCommand(
  input: AutomationCommandInput,
  deps: {
    readonly io: CliIo;
    readonly env: EnvTable;
    readonly homedir?: string | undefined;
    readonly now?: (() => number) | undefined;
    readonly alive?: ((pid: number) => boolean) | undefined;
  },
): Promise<number> {
  return run(input, {
    ...deps,
    scheduler: automationSchedulerStatusFor,
    open: async () => {
      const runtime = openProcess({
        home: resolveHome(deps.env, { homedir: deps.homedir }),
        ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
        env: deps.env,
      });
      try {
        const { userId } = await resolveSettings(runtime, deps.env, {
          ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
        });
        return { runtime, userId };
      } catch (error) {
        runtime.dispose();
        throw error;
      }
    },
  });
}

export type AutomationDeps = Parameters<typeof automationCommand>[1];

import {
  readExternalConfig,
  upsertExternalProfile,
  removeExternalProfile,
  resumeExternalDelivery,
} from '@topos/plugin-external-agent';
import type { CliIo } from '../cli.js';
import { EXIT_CODES } from '../exit-codes.js';
import type { ExternalArgs } from './external-args.js';
import type { EnvTable } from './config.js';
import { openProcess } from './runtime-scopes.js';
import { resolveHome, resolveSettings } from './settings.js';
import { createCliExternalRuntime } from './external-runtime.js';

export async function externalAgentCommand(
  command: ExternalArgs,
  deps: { io: CliIo; env: EnvTable; homedir?: string | undefined },
): Promise<number> {
  const context = openProcess({
    home: resolveHome(deps.env, { homedir: deps.homedir }),
    env: deps.env,
    homedir: deps.homedir,
  });
  let runtime: ReturnType<typeof createCliExternalRuntime> | undefined;
  const execute = async () => {
    const settings = await resolveSettings(context, deps.env);
    const output = (value: unknown) => deps.io.out(JSON.stringify(value, null, 2));
    if (command.action === 'list') {
      output(await readExternalConfig(context.docs));
      return EXIT_CODES.OK;
    }
    if (command.action === 'upsert' || command.action === 'remove') {
      output(
        await (command.action === 'upsert'
          ? upsertExternalProfile(context.docs, command.profile)
          : removeExternalProfile(context.docs, command.id)),
      );
      return EXIT_CODES.OK;
    }
    runtime = createCliExternalRuntime(context, settings.userId, deps.env);
    await runtime.ready;
    if (command.action === 'check') {
      output(await runtime.check(command.id));
      return EXIT_CODES.OK;
    }
    if (command.action === 'tasks') {
      output(
        (await runtime.manager.repository.list()).filter(
          (task) => task.workspaceId === settings.workspaceId,
        ),
      );
      return EXIT_CODES.OK;
    }
    if (!('sessionId' in command)) {
      throw new Error('任务命令未接线。');
    }
    const task = await runtime.manager.repository.get(
      command.id,
      command.sessionId,
      settings.workspaceId,
    );
    if (command.action === 'inspect') {
      output(task);
    } else if (command.action === 'logs') {
      output(await runtime.manager.options.journal.read(task));
    } else if (command.action === 'cancel') {
      output(await runtime.manager.cancel(task.id, command.sessionId, settings.workspaceId));
    } else if (command.action === 'resume-pending') {
      output(await resumePending(runtime, task.id, command, settings.workspaceId));
    } else {
      if (['running', 'queued', 'awaiting-authorization'].includes(task.status)) {
        throw new Error('请先停止任务，再审阅差异或合入。');
      }
      if (command.action === 'diff') {
        output(await runtime.manager.options.workspace.diff(task.directory, command.targetBranch));
      } else {
        output(
          await runtime.manager.merge(
            task.id,
            command.sessionId,
            command.fingerprint!,
            command.targetBranch,
            settings.workspaceId,
          ),
        );
      }
    }
    return EXIT_CODES.OK;
  };
  let code: number = EXIT_CODES.ERROR;
  try {
    code = await execute();
  } catch (error) {
    deps.io.err(error instanceof Error ? error.message : String(error));
  } finally {
    try {
      await runtime?.close();
    } catch (error) {
      code = EXIT_CODES.ERROR;
      deps.io.err(error instanceof Error ? error.message : String(error));
    } finally {
      context.dispose();
    }
  }
  return code;
}

async function resumePending(
  runtime: ReturnType<typeof createCliExternalRuntime>,
  id: string,
  command: { sessionId: string; instructionId?: string },
  workspaceId: string,
) {
  await resumeExternalDelivery(
    runtime.manager,
    id,
    command.sessionId,
    workspaceId,
    command.instructionId!,
    async () => true,
  );
  return runtime.manager.wait(id, command.sessionId, undefined, workspaceId);
}

import { randomUUID } from 'node:crypto';

import type {
  DuplexProcess,
  PluginProcessRunAttachmentProvider,
  ProcessLaunch,
  ProcessSupervisor,
} from '@topos/plugin-node-api';

import type { AgentProfile, ExternalProvider } from '../ports.js';

const INHERITED_ENV_KEYS = new Set([
  'APPDATA',
  'COLORTERM',
  'ComSpec',
  'HOME',
  'LANG',
  'LC_ALL',
  'LOCALAPPDATA',
  'LOGNAME',
  'PATH',
  'PATHEXT',
  'SHELL',
  'SystemRoot',
  'TEMP',
  'TERM',
  'TMP',
  'TMPDIR',
  'USER',
  'USERPROFILE',
  'XDG_CACHE_HOME',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
]);

function executableIdOf(
  command: string,
  profiles: readonly AgentProfile[],
): ExternalProvider | 'git' {
  if (command === 'git') {
    return 'git';
  }
  const matches = profiles.filter((profile) => profile.enabled && profile.command === command);
  if (matches.length !== 1) {
    throw new Error('外部 Agent 进程命令未绑定唯一已启用档案。');
  }
  return matches[0]!.provider;
}

/** owner 把旧 provider 端口收敛为声明式 request；每次 launch 都有独立 run scope。 */
export function createExternalTaskProcessSupervisor(options: {
  readonly runs: PluginProcessRunAttachmentProvider;
  readonly profiles: () => Promise<readonly AgentProfile[]>;
  readonly environment: Readonly<Record<string, string | undefined>>;
}): ProcessSupervisor {
  const active = new Set<DuplexProcess>();
  return Object.freeze({
    async launch(input: ProcessLaunch): Promise<DuplexProcess> {
      const executableId = executableIdOf(input.command, await options.profiles());
      const attachment = await options.runs.open({
        runId: `external:${executableId}:${randomUUID()}`,
        workspaceRoot: input.cwd,
      });
      try {
        const child = await attachment.processes.launch({
          requestId: 'external-task-runtime',
          executableId,
          args: input.args,
          inheritEnvKeys: Object.keys(input.env).filter(
            (key) => INHERITED_ENV_KEYS.has(key) && options.environment[key] === input.env[key],
          ),
          cwdKind: 'workspace',
          cwdReference: attachment.processes.workspaceCwd,
          network: executableId !== 'git',
          gui: false,
          signals: ['terminate'],
          readyDeadlineMs: 30_000,
          health: 'process',
          restart: { maxAttempts: 0, windowMs: 60_000 },
          stdout: input.stdout,
          stderr: input.stderr,
        });
        let closePromise: Promise<void> | undefined;
        const close = (): Promise<void> => {
          closePromise ??= (async () => {
            try {
              await attachment.close();
            } finally {
              active.delete(handle);
            }
          })();
          return closePromise;
        };
        const handle: DuplexProcess = Object.freeze({
          exited: child.exited.finally(close),
          write: (data: string) => child.write(data),
          end: () => child.end(),
          async stop() {
            try {
              await child.stop();
            } finally {
              await close();
            }
          },
        });
        active.add(handle);
        return handle;
      } catch (error) {
        const launchError =
          error instanceof Error && error.message.includes('grant-missing-or-revoked')
            ? new Error(
                '本机程序尚未获准执行任务。请在 Agent 运行时设置中选择「授权运行」，然后重试。',
                { cause: error },
              )
            : error;
        // 清理失败不得吞掉启动失败的根因：两者一并上报，cause 指向原始错误。
        try {
          await attachment.close();
        } catch (cleanupError) {
          throw new AggregateError(
            [launchError, cleanupError],
            '外部任务进程启动失败，且运行附件释放失败。',
            { cause: launchError },
          );
        }
        throw launchError;
      }
    },
    async dispose() {
      await Promise.allSettled([...active].map((child) => child.stop()));
    },
  });
}

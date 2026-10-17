import { requiredString } from '@topos/core/plugin-control';
import {
  backgroundServiceContribution,
  controlContribution,
  type DuplexProcess,
  type PluginBackgroundServiceContext,
  type PluginControlContribution,
  type ProcessLaunch,
  type ProcessSupervisor,
} from '@topos/plugin-node-api';
import path from 'node:path';

import { readExternalConfig, recordExternalCheck } from '../config.js';
import { createExternalProfileQueries } from '../profile-queries.js';

export const EXTERNAL_PROFILE_CHECK_SERVICE = 'external-agent.profile-check';
export const EXTERNAL_PROFILE_CHECK_METHOD = 'external-agent.check';

interface ActiveProfileCheck {
  readonly context: RequiredContext;
  supervisor?: ProcessSupervisor | undefined;
  readonly sequences: Map<string, number>;
  readonly inFlight: Set<Promise<unknown>>;
  closed: boolean;
}

type RequiredContext = PluginBackgroundServiceContext & {
  readonly runtime: NonNullable<PluginBackgroundServiceContext['runtime']>;
};

export interface ExternalProfileCheckContributions {
  readonly background: ReturnType<typeof backgroundServiceContribution>;
  readonly control: PluginControlContribution;
}

function requiredContext(context: PluginBackgroundServiceContext): RequiredContext {
  if (context.runtime === undefined) {
    throw new Error('当前宿主没有提供插件配置存储，无法检查外部 Agent。');
  }
  return context as RequiredContext;
}

const PROFILE_ENVIRONMENT_KEYS = [
  'PATH',
  'HOME',
  'USER',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
] as const;

function environmentOf(
  environment: Readonly<Record<string, string | undefined>> | undefined,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    PROFILE_ENVIRONMENT_KEYS.flatMap((key) => {
      const value = environment?.[key];
      return value === undefined ? [] : [[key, value] as const];
    }),
  );
}

function executableIdOf(command: string): string {
  const name = path
    .basename(command)
    .replace(/\.(?:cmd|exe)$/iu, '')
    .toLowerCase();
  const id = { codex: 'codex', claude: 'claude', gemini: 'gemini', agy: 'antigravity' }[name];
  if (id === undefined) {
    throw new Error('该外部 Agent 程序未在插件 process capability 中声明。');
  }
  return id;
}

export function createExternalProfileProcessSupervisor(
  processes: NonNullable<PluginBackgroundServiceContext['processes']>,
  active: () => boolean = () => true,
): ProcessSupervisor {
  const children = new Set<DuplexProcess>();
  let closed = false;
  let closing: Promise<void> | undefined;
  const closeAll = async (): Promise<void> => {
    closed = true;
    const stopping = [...children].map((child) => child.stop());
    children.clear();
    const settled = await Promise.allSettled(stopping);
    const failures = settled.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [],
    );
    if (failures.length > 0) {
      throw new AggregateError(failures, '外部 Agent 档案检查进程回收失败。');
    }
  };
  return {
    async launch(options: ProcessLaunch): Promise<DuplexProcess> {
      if (closed || !active()) {
        throw new Error('外部 Agent 档案检查服务已经停止。');
      }
      const executableId = executableIdOf(options.command);
      const launched = await processes.launch({
        requestId: 'external-profile-check',
        executableId,
        args: options.args,
        inheritEnvKeys: PROFILE_ENVIRONMENT_KEYS.filter((key) => key in options.env),
        cwdKind: 'user-home',
        network: false,
        gui: false,
        signals: ['terminate'],
        readyDeadlineMs: 30_000,
        health: 'process',
        restart: { maxAttempts: 0, windowMs: 60_000 },
        stdout: options.stdout,
        stderr: options.stderr,
      });
      let stopping: Promise<void> | undefined;
      const child: DuplexProcess = {
        exited: launched.exited,
        write: (data) => launched.write(data),
        end: () => launched.end(),
        stop() {
          stopping ??= Promise.resolve().then(() => launched.stop());
          return stopping;
        },
      };
      if (closed || !active()) {
        await child.stop();
        throw new Error('外部 Agent 档案检查服务已经停止。');
      }
      children.add(child);
      const release = (): void => void children.delete(child);
      void child.exited.then(release, release);
      return child;
    },
    dispose(): Promise<void> {
      closing ??= closeAll();
      return closing;
    },
  };
}

function assertCurrent(
  current: ActiveProfileCheck | undefined,
  expected: ActiveProfileCheck,
  profileId: string,
  sequence: number,
): void {
  if (current !== expected || expected.closed || expected.sequences.get(profileId) !== sequence) {
    throw new Error('已有更新的档案检查，本次旧结果已作废。');
  }
}

/** 档案探测与持久化共用同一个 owner activation 闭包，不再经 Host runtime facade。 */
export function createExternalProfileCheckContributions(): ExternalProfileCheckContributions {
  let active: ActiveProfileCheck | undefined;
  const background = backgroundServiceContribution((rawContext) => {
    if (active !== undefined) {
      throw new Error('外部 Agent 档案检查服务已经启动。');
    }
    const context = requiredContext(rawContext);
    const instance: ActiveProfileCheck = {
      context,
      sequences: new Map(),
      inFlight: new Set(),
      closed: false,
    };
    if (context.processes !== undefined) {
      instance.supervisor = createExternalProfileProcessSupervisor(
        context.processes,
        () => active === instance && !instance.closed,
      );
    }
    active = instance;
    let closing: Promise<void> | undefined;
    const closeInstance = async (): Promise<void> => {
      if (active === instance) {
        active = undefined;
      }
      instance.closed = true;
      let disposalError: unknown;
      try {
        await instance.supervisor?.dispose();
      } catch (error: unknown) {
        disposalError = error;
      }
      await Promise.allSettled([...instance.inFlight]);
      instance.sequences.clear();
      if (disposalError !== undefined) {
        throw disposalError;
      }
    };
    return {
      close() {
        closing ??= closeInstance();
        return closing;
      },
    };
  });
  const control = controlContribution(
    [EXTERNAL_PROFILE_CHECK_METHOD],
    async (_context, method, params) => {
      if (method !== EXTERNAL_PROFILE_CHECK_METHOD) {
        throw new Error(`不支持的外部 Agent 控制方法：${method}`);
      }
      const instance = active;
      if (instance === undefined || instance.closed) {
        throw new Error('外部 Agent 档案检查服务尚未启动。');
      }
      if (instance.supervisor === undefined) {
        throw new Error('当前宿主没有提供受监管的进程能力，无法检查外部 Agent。');
      }
      const profileId = requiredString(params, 'id');
      const sequence = (instance.sequences.get(profileId) ?? 0) + 1;
      instance.sequences.set(profileId, sequence);
      const checking = createExternalProfileQueries({
        profiles: async () => (await readExternalConfig(instance.context.runtime.docs)).profiles,
        supervisor: instance.supervisor,
        environment: environmentOf(instance.context.environment),
        cwd: instance.context.home,
        async record(availability, profile) {
          assertCurrent(active, instance, profileId, sequence);
          const saved = await recordExternalCheck(
            instance.context.runtime.docs,
            availability,
            profile,
            () => assertCurrent(active, instance, profileId, sequence),
          );
          return saved.checks.find((check) => check.profileId === profile.id) ?? availability;
        },
      }).check(profileId);
      instance.inFlight.add(checking);
      try {
        return await checking;
      } finally {
        instance.inFlight.delete(checking);
      }
    },
  );
  return Object.freeze({ background, control });
}

import { requiredString } from '@topos/core/plugin-control';
import type { SessionEnginePermission } from '@topos/plugin-contract';
import {
  createBackgroundLifecycle,
  backgroundServiceContribution,
  controlContribution,
  type DuplexProcess,
  type PluginBackgroundServiceContext,
  type PluginControlContribution,
  type ProcessLaunch,
  type ProcessSupervisor,
} from '@topos/plugin-node-api';
import { programNameOf } from '../codex-program.js';
import { engineCheckProfiles, readExternalConfig, recordExternalCheck } from '../config.js';
import {
  createEngineModelCatalog,
  listEngineModels,
  type EngineModelRow,
} from '../engine/engine-models.js';
import {
  engineCheckProfile,
  EXTERNAL_ENGINE_MODEL_METHODS,
  EXTERNAL_ENGINES,
  type ExternalEngine,
} from '../engine/engines.js';
import { createExternalProfileQueries } from '../profile-queries.js';
import { createEngineLogins, type EngineLogins, type LoginStatus } from './engine-login.js';

export const EXTERNAL_PROFILE_CHECK_SERVICE = 'local-engines.profile-check';
export const EXTERNAL_PROFILE_CHECK_METHOD = 'local-engines.check';
/** 检查与列模型用的进程请求（主目录、不联网），与清单 `runtime.nativeCapabilities` 一致。 */
export const LOCAL_ENGINES_CHECK_REQUEST = 'local-engines-check';
/** 应用代跑登录的三个方法：开始、读进度、取消。入参 `{ id }` 是引擎检查档案的标识。 */
export const ENGINE_LOGIN_METHODS = Object.freeze({
  start: 'local-engines.login.start',
  status: 'local-engines.login.status',
  cancel: 'local-engines.login.cancel',
});

function isLoginMethod(method: string): boolean {
  return (Object.values(ENGINE_LOGIN_METHODS) as string[]).includes(method);
}

async function engineLogin(
  instance: ActiveProfileCheck,
  method: string,
  profileId: string,
): Promise<LoginStatus> {
  const profile = engineCheckProfiles().find((one) => one.id === profileId);
  if (profile === undefined) {
    throw new Error(`未知的外部 Agent 档案：${profileId}`);
  }
  const logins = instance.logins;
  if (logins === undefined) {
    throw new Error('当前宿主没有提供受监管的进程能力，无法检查外部 Agent。');
  }
  const executableId = executableIdOf(profile.command) as 'codex' | 'claude';
  if (method === ENGINE_LOGIN_METHODS.start) {
    return logins.start(executableId);
  }
  return method === ENGINE_LOGIN_METHODS.cancel
    ? logins.cancel(executableId)
    : logins.status(executableId);
}

interface ActiveProfileCheck {
  readonly context: RequiredContext;
  supervisor?: ProcessSupervisor | undefined;
  readonly sequences: Map<string, number>;
  readonly inFlight: Set<Promise<unknown>>;
  readonly lifecycle: ReturnType<typeof createBackgroundLifecycle>;
  /** 本次激活内各引擎上一次列出的模型行（暂不可用时回落用）。 */
  catalog?: ReturnType<typeof createEngineModelCatalog>;
  /** 应用代跑的登录进程（宿主没给进程能力时缺席）。 */
  logins?: EngineLogins | undefined;
  closed: boolean;
}

type RequiredContext = PluginBackgroundServiceContext & {
  readonly runtime: NonNullable<PluginBackgroundServiceContext['runtime']>;
};

export interface ExternalProfileCheckContributions {
  readonly background: ReturnType<typeof backgroundServiceContribution>;
  readonly control: PluginControlContribution;
  /** 这个 control 持有的全部方法：档案检查与两款引擎的列模型。 */
  readonly methods: readonly string[];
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

/**
 * 用户自己指定的 Codex 配置目录。清单把它声明为 Codex 的字面量键（不在继承名单里），
 * 所以单独取出、只交给 Codex，与用户运行时里起的 Codex 读同一份用户配置。
 */
const CODEX_CONFIG_KEY = 'CODEX_HOME';

function environmentOf(
  environment: Readonly<Record<string, string | undefined>> | undefined,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    [...PROFILE_ENVIRONMENT_KEYS, CODEX_CONFIG_KEY].flatMap((key) => {
      const value = environment?.[key];
      return value === undefined ? [] : [[key, value] as const];
    }),
  );
}

/** 清单里只有 Codex 声明了这个字面量键；用户没设就不带，由 Codex 自己落到默认目录。 */
function literalEnvOf(
  executableId: string,
  env: Readonly<Record<string, string>>,
): { readonly literalEnv?: Readonly<Record<string, string>> } {
  const value = env[CODEX_CONFIG_KEY];
  return executableId === 'codex' && value !== undefined
    ? { literalEnv: { [CODEX_CONFIG_KEY]: value } }
    : {};
}

function executableIdOf(command: string): string {
  const id = ({ codex: 'codex', claude: 'claude' } as Record<string, string>)[
    programNameOf(command)
  ];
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
        requestId: LOCAL_ENGINES_CHECK_REQUEST,
        executableId,
        args: options.args,
        inheritEnvKeys: PROFILE_ENVIRONMENT_KEYS.filter((key) => key in options.env),
        ...literalEnvOf(executableId, options.env),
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

/**
 * 常驻进程上的模型目录（P2-6）：该用户已有可用的常驻进程时交回引擎行，否则缺席。由插件入口从
 * 用户运行时门面接来；不给即只走一次性检查进程。
 */
export type HostedEngineModels = (
  engine: ExternalEngine,
) => Promise<readonly EngineModelRow[] | undefined> | undefined;

/** 档案探测与持久化共用同一个 owner activation 闭包，不再经 Host runtime facade。 */
export function createExternalProfileCheckContributions(
  hosted?: HostedEngineModels,
): ExternalProfileCheckContributions {
  let active: ActiveProfileCheck | undefined;
  const background = backgroundServiceContribution((rawContext) => {
    if (active !== undefined) {
      throw new Error('外部 Agent 档案检查服务已经启动。');
    }
    const context = requiredContext(rawContext);
    const inFlight = new Set<Promise<unknown>>();
    const lifecycle = createBackgroundLifecycle();
    const instance: ActiveProfileCheck = {
      context,
      sequences: new Map(),
      inFlight,
      lifecycle,
      closed: false,
    };
    if (context.processes !== undefined) {
      instance.logins = createEngineLogins({
        processes: context.processes,
        environment: context.environment ?? {},
      });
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
      await instance.logins?.close();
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
      lifecycle,
      close() {
        closing ??= closeInstance();
        return closing;
      },
    };
  });
  const methods = Object.freeze([
    EXTERNAL_PROFILE_CHECK_METHOD,
    ...EXTERNAL_ENGINE_MODEL_METHODS,
    ...Object.values(ENGINE_LOGIN_METHODS),
  ]);
  const control = controlContribution(methods, async (_context, method, params) => {
    if (!methods.includes(method)) {
      throw new Error(`不支持的外部 Agent 控制方法：${method}`);
    }
    const instance = active;
    if (instance === undefined || instance.closed) {
      throw new Error('外部 Agent 档案检查服务尚未启动。');
    }
    if (isLoginMethod(method)) {
      return engineLogin(instance, method, requiredString(params, 'id'));
    }
    const supervisor = instance.supervisor;
    if (supervisor === undefined) {
      throw new Error('当前宿主没有提供受监管的进程能力，无法检查外部 Agent。');
    }
    return instance.lifecycle.run(async () => {
      const work =
        method === EXTERNAL_PROFILE_CHECK_METHOD
          ? checkProfile(instance, supervisor, requiredString(params, 'id'), () => active)
          : engineModels(instance, supervisor, method, params.engineId, hosted);
      instance.inFlight.add(work);
      try {
        return await work;
      } finally {
        instance.inFlight.delete(work);
      }
    });
  });
  return Object.freeze({ background, control, methods });
}

function checkProfile(
  instance: ActiveProfileCheck,
  supervisor: ProcessSupervisor,
  profileId: string,
  current: () => ActiveProfileCheck | undefined,
): Promise<unknown> {
  const sequence = (instance.sequences.get(profileId) ?? 0) + 1;
  instance.sequences.set(profileId, sequence);
  return createExternalProfileQueries({
    // 每款引擎的合成档案可检查：恢复行按引擎取结论（P1-f）。
    profiles: async () => engineCheckProfiles(),
    supervisor,
    environment: environmentOf(instance.context.environment),
    // 与宿主授权预览同一组输入：宿主完整环境，不是检查进程继承的那几个键。
    lookup: { environment: instance.context.environment ?? {} },
    cwd: instance.context.home,
    async record(availability, profile) {
      assertCurrent(current(), instance, profileId, sequence);
      const saved = await recordExternalCheck(
        instance.context.runtime.docs,
        availability,
        profile,
        () => assertCurrent(current(), instance, profileId, sequence),
      );
      return saved.checks.find((check) => check.profileId === profile.id) ?? availability;
    },
  }).check(profileId);
}

/**
 * 宿主 `session.engines.list` 调来的列模型方法（清单 `sessionEngines[].models`）：进程与档案检查
 * 共用同一个检查请求监管器（主目录、不联网）。返回 `{ models }`，每行由宿主补 owner 与 engineId。
 * 该用户已有可用的常驻进程（P2-6）时先用它的目录，不另起进程。
 */
async function engineModels(
  instance: ActiveProfileCheck,
  supervisor: ProcessSupervisor,
  method: string,
  engineId: unknown,
  hosted: HostedEngineModels | undefined,
): Promise<{ readonly models: readonly EngineModelRow[] }> {
  const engine = EXTERNAL_ENGINES.find((one) => one.models === method);
  // 宿主入参 `{ workspaceId?, engineId }`：给了引擎标识就必须与方法所属引擎一致。
  if (engine === undefined || (engineId !== undefined && engineId !== engine.id)) {
    throw new Error(`不支持的外部 Agent 控制方法：${method}`);
  }
  // 撤销或未授权后不给模型行：常驻进程上的目录不经授权账本，只能看这款引擎落盘的结论。
  const { checks, defaultPermission } = await readExternalConfig(instance.context.runtime.docs);
  const profileId = engineCheckProfile(engine).id;
  if (checks.find((check) => check.profileId === profileId)?.state === 'permission-required') {
    return { models: [] };
  }
  instance.catalog ??= createEngineModelCatalog(
    async (one) =>
      (await hosted?.(one)) ??
      listEngineModels(
        one,
        supervisor,
        environmentOf(instance.context.environment),
        instance.context.home,
      ),
  );
  return { models: withDefaultPermission(await instance.catalog.rows(engine), defaultPermission) };
}

/** 新任务默认档（E9）只挂在支持它的行上；不支持的行不带，由平台按缺省档走。 */
function withDefaultPermission(
  rows: readonly EngineModelRow[],
  level: SessionEnginePermission | undefined,
): readonly EngineModelRow[] {
  return level === undefined
    ? rows
    : rows.map((row) =>
        row.permissionLevels.includes(level) ? { ...row, defaultPermission: level } : row,
      );
}

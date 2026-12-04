import type {
  DuplexProcess,
  PluginDataScopeHandle,
  PluginDataScopeIdentity,
  PluginIdentity,
  PluginProcessLaunch,
  ProcessLaunch,
} from '../index.js';
import type { ProcessExecutableBindingV1 } from '@topos/plugin-contract';

import {
  authorizeProcessLaunch,
  processExecutableBinding,
  type ProcessAuthorizationCatalogEntryV1,
  type ProcessAuthorizationResultV1,
  type ProcessDeploymentCeilingV1,
  type ProcessExecutableGrantV1,
  type ProcessGrantIdentityV1,
  type ProcessLaunchIntentV1,
} from './process-policy-broker.js';
import type { ProcessExecutableResolver } from './process-executable-resolver.js';
import type { ProcessGrantLedger } from './process-grant-ledger.js';
import { launcherEnvironment } from './user-command-locations.js';

type AuthorizedLaunchV1 = Extract<
  ProcessAuthorizationResultV1,
  { readonly ok: true }
>['authorized'];

export interface NodeProcessBackendPort {
  launch(input: AuthorizedLaunchV1, launch: ProcessLaunch): Promise<NodeProcessHandle>;
  dispose?(): Promise<void>;
}

export type NodeProcessHandle = DuplexProcess;

export interface NodeProcessLaunchRequestV1 {
  readonly plugin: PluginIdentity;
  readonly scope: PluginDataScopeHandle;
  readonly launch: PluginProcessLaunch;
  readonly resolveWorkspaceCwd?: (() => Promise<string>) | undefined;
}

export type NodeProcessLaunchResultV1 =
  | { readonly ok: false; readonly code: string }
  | { readonly ok: true; readonly handle: NodeProcessHandle };

export interface NodeProcessCatalogEntryV1 extends ProcessAuthorizationCatalogEntryV1 {
  readonly packageRoot: string;
}

function identityKey(identity: PluginIdentity): string {
  return `${identity.id}\0${identity.version}\0${String(identity.generation)}`;
}

function dataScopeKey(identity: PluginDataScopeIdentity): string {
  return [identityKey(identity.plugin), identity.kind, identity.id, String(identity.epoch)].join(
    '\0',
  );
}

function grantKey(identity: ProcessGrantIdentityV1): string {
  return `${identity.plugin.id}\0${identity.plugin.packageDigest}\0${identity.requestId}\0${identity.executableId}`;
}

interface ActiveProcessRecord {
  readonly grantKey: string;
  readonly scopeKey: string;
  invalidated: boolean;
  handle?: NodeProcessHandle;
  release: () => void;
  resolveLaunch: (handle: NodeProcessHandle | undefined) => void;
  readonly launched: Promise<NodeProcessHandle | undefined>;
  stopping?: Promise<void>;
}

export interface NodeProcessPolicyDependencies {
  readonly ledger: ProcessGrantLedger;
  readonly resolver: ProcessExecutableResolver;
  readonly backend: NodeProcessBackendPort;
  readonly deployment: ProcessDeploymentCeilingV1;
  readonly catalogOf: (plugin: PluginIdentity) => NodeProcessCatalogEntryV1 | undefined;
  readonly home: string;
  /** **每次解析时现读 `PATH`**：宿主在就绪之后才回填用户 shell 的那份，装配时取值就过期了。 */
  readonly environment: Readonly<Record<string, string | undefined>>;
}

class ActiveProcessRegistry {
  private readonly records = new Set<ActiveProcessRecord>();

  register(scope: PluginDataScopeHandle, key: string): ActiveProcessRecord {
    const identity = scope.assertActive();
    let resolveLaunch!: (handle: NodeProcessHandle | undefined) => void;
    const launched = new Promise<NodeProcessHandle | undefined>((resolve) => {
      resolveLaunch = resolve;
    });
    const record: ActiveProcessRecord = {
      grantKey: key,
      scopeKey: dataScopeKey(identity),
      invalidated: false,
      release: () => undefined,
      resolveLaunch,
      launched,
    };
    this.records.add(record);
    record.release = scope.onInvalidate(() => {
      record.invalidated = true;
      queueMicrotask(() => void this.stop(record).catch(() => undefined));
    });
    return record;
  }

  attach(record: ActiveProcessRecord, handle: NodeProcessHandle): void {
    record.handle = handle;
    record.resolveLaunch(handle);
  }

  async abort(record: ActiveProcessRecord): Promise<void> {
    record.resolveLaunch(undefined);
    await this.stop(record);
  }

  stop(record: ActiveProcessRecord): Promise<void> {
    record.invalidated = true;
    record.stopping ??= (async () => {
      try {
        const handle = await record.launched;
        await handle?.stop();
      } finally {
        record.release();
        record.release = () => undefined;
        this.records.delete(record);
      }
    })();
    return record.stopping;
  }

  handle(record: ActiveProcessRecord): NodeProcessHandle {
    const handle = record.handle!;
    return Object.freeze({
      exited: handle.exited,
      write: (data: string) => handle.write(data),
      end: () => handle.end(),
      ...(handle.resize === undefined
        ? {}
        : { resize: (columns: number, rows: number) => handle.resize!(columns, rows) }),
      ...(handle.interrupt === undefined ? {} : { interrupt: () => handle.interrupt!() }),
      stop: () => this.stop(record),
    });
  }

  async revoke(key: string): Promise<void> {
    await Promise.allSettled(
      [...this.records]
        .filter((record) => record.grantKey === key)
        .map((record) => this.stop(record)),
    );
  }

  async closeScope(scope: PluginDataScopeIdentity): Promise<void> {
    const key = dataScopeKey(scope);
    await Promise.allSettled(
      [...this.records]
        .filter((record) => record.scopeKey === key)
        .map((record) => this.stop(record)),
    );
  }

  async dispose(): Promise<void> {
    await Promise.allSettled([...this.records].map((record) => this.stop(record)));
  }
}

export interface NodeProcessPolicy {
  launch(request: NodeProcessLaunchRequestV1): Promise<NodeProcessLaunchResultV1>;
  /** `binding` 取清单里该程序的绑定方式；`entry` 撤掉所有包摘要下的同名授权。缺省 `content`。 */
  revoke(identity: ProcessGrantIdentityV1, binding?: ProcessExecutableBindingV1): Promise<void>;
  closeScope(scope: PluginDataScopeIdentity): Promise<void>;
  dispose(): Promise<void>;
}

function intentOf(launch: PluginProcessLaunch): ProcessLaunchIntentV1 {
  return {
    ...(launch.pty === undefined ? {} : { pty: true }),
    requestId: launch.requestId,
    executableId: launch.executableId,
    args: launch.args,
    env: {
      inheritKeys: launch.inheritEnvKeys,
      literalKeys: Object.keys(launch.literalEnv ?? {}),
      secretSlots: [],
    },
    cwdKind: launch.cwdKind,
    network: launch.network,
    gui: launch.gui,
    signals: launch.signals,
    readyDeadlineMs: launch.readyDeadlineMs,
    health: launch.health,
    restart: launch.restart,
  };
}

async function resolveLaunchCwd(
  home: string,
  request: NodeProcessLaunchRequestV1,
  cwdKind: ProcessLaunchIntentV1['cwdKind'],
  invalidated: () => boolean,
): Promise<
  { readonly ok: true; readonly cwd: string } | { readonly ok: false; readonly code: string }
> {
  try {
    if (cwdKind === 'user-home') {
      return { ok: true, cwd: home };
    }
    if (cwdKind !== 'workspace' || request.resolveWorkspaceCwd === undefined) {
      return { ok: false, code: 'cwd-resolution-unavailable' };
    }
    const cwd = await request.resolveWorkspaceCwd();
    request.scope.assertActive();
    return invalidated() ? { ok: false, code: 'scope-expired' } : { ok: true, cwd };
  } catch {
    return {
      ok: false,
      code: invalidated() ? 'scope-expired' : 'cwd-resolution-failed',
    };
  }
}

function inheritedEnvironment(
  keys: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
) {
  return Object.fromEntries(
    keys.flatMap((key) =>
      environment[key] === undefined ? [] : [[key, environment[key]!] as const],
    ),
  );
}

/** 只取已经过授权判定的那几个键。 */
function literalEnvironment(
  keys: readonly string[],
  values: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  return Object.fromEntries(
    keys.flatMap((key) => (values?.[key] === undefined ? [] : [[key, values[key]] as const])),
  );
}

/**
 * 子进程环境只含已授权的键。入口绑定启动的是入口本身（脚本入口要靠同目录的解释器）：已授权
 * 继承 PATH 时把入口目录排到最前；没授权 PATH 就不凭空加这个键。
 */
function launchEnvironment(
  authorized: AuthorizedLaunchV1,
  host: Readonly<Record<string, string | undefined>>,
  literalEnv: Readonly<Record<string, string>> | undefined,
  binding: ProcessExecutableBindingV1,
): Readonly<Record<string, string>> {
  const environment = {
    ...inheritedEnvironment(authorized.intent.env.inheritKeys, host),
    ...literalEnvironment(authorized.intent.env.literalKeys, literalEnv),
  };
  return binding === 'entry' && environment.PATH !== undefined
    ? launcherEnvironment(authorized.executable.path, environment)
    : environment;
}

function requestedExecutable(catalog: NodeProcessCatalogEntryV1, intent: ProcessLaunchIntentV1) {
  return catalog.manifest.runtime.nativeCapabilities
    ?.find((candidate) => candidate.id === 'process' && candidate.requestId === intent.requestId)
    ?.executables.find((candidate) => candidate.id === intent.executableId);
}

function backendFailureCode(error: unknown): string {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
  const known = [
    'PTY_COMPONENT_NOT_EXECUTABLE',
    'PTY_COMPONENT_MISSING',
    'PROCESS_CWD_UNAVAILABLE',
    'PROCESS_EXECUTABLE_UNAVAILABLE',
    'PROCESS_EXITED',
  ];
  return code !== undefined && known.includes(code) ? code : 'backend-launch-failed';
}

async function launchAuthorized(
  options: NodeProcessPolicyDependencies,
  registry: ActiveProcessRegistry,
  request: NodeProcessLaunchRequestV1,
  catalog: NodeProcessCatalogEntryV1,
  scope: ReturnType<PluginDataScopeHandle['assertActive']>,
  intent: ProcessLaunchIntentV1,
  identity: ProcessGrantIdentityV1,
  grant: ProcessExecutableGrantV1,
): Promise<NodeProcessLaunchResultV1> {
  const executable = requestedExecutable(catalog, intent);
  if (executable === undefined) {
    return { ok: false, code: 'manifest-request-missing' };
  }
  const preflight = authorizeProcessLaunch({
    catalog,
    deployment: options.deployment,
    grant,
    intent,
    observed: grant.executable,
    plugin: request.plugin,
    scope,
  });
  if (!preflight.ok) {
    return preflight;
  }
  const binding = processExecutableBinding(executable);
  const record = registry.register(request.scope, grantKey(identity));
  let observed;
  let activeScope;
  try {
    observed = await options.resolver.resolve({
      packageRoot: catalog.packageRoot,
      request: executable,
      grant,
      pathValue: options.environment.PATH,
    });
    activeScope = request.scope.assertActive();
  } catch {
    await registry.abort(record);
    return {
      ok: false,
      code: record.invalidated ? 'scope-expired' : 'executable-resolution-failed',
    };
  }
  const decision = authorizeProcessLaunch({
    catalog,
    deployment: options.deployment,
    grant,
    intent,
    observed,
    plugin: request.plugin,
    scope: activeScope,
  });
  if (!decision.ok || record.invalidated) {
    await registry.abort(record);
    return decision.ok ? { ok: false, code: 'scope-expired' } : decision;
  }
  const cwd = await resolveLaunchCwd(
    options.home,
    request,
    decision.authorized.intent.cwdKind,
    () => record.invalidated,
  );
  if (!cwd.ok) {
    await registry.abort(record);
    return cwd;
  }
  const environment = launchEnvironment(
    decision.authorized,
    options.environment,
    request.launch.literalEnv,
    binding,
  );
  try {
    registry.attach(
      record,
      await options.backend.launch(decision.authorized, {
        ...(request.launch.pty === undefined ? {} : { pty: request.launch.pty }),
        command: decision.authorized.executable.path,
        args: decision.authorized.intent.args,
        cwd: cwd.cwd,
        env: environment,
        stdout: request.launch.stdout,
        stderr: request.launch.stderr,
      }),
    );
  } catch (error) {
    await registry.abort(record);
    return { ok: false, code: backendFailureCode(error) };
  }
  if (record.invalidated) {
    await registry.stop(record).catch(() => undefined);
    return { ok: false, code: 'scope-expired' };
  }
  return { ok: true, handle: registry.handle(record) };
}

export function createNodeProcessPolicy(options: NodeProcessPolicyDependencies): NodeProcessPolicy {
  const registry = new ActiveProcessRegistry();
  return {
    async launch(request) {
      const intent = intentOf(request.launch);
      const catalog = options.catalogOf(request.plugin);
      if (
        catalog === undefined ||
        catalog.manifest.id !== request.plugin.id ||
        catalog.manifest.version !== request.plugin.version
      ) {
        return { ok: false, code: 'catalog-identity-mismatch' };
      }
      let scope;
      try {
        scope = request.scope.assertActive();
      } catch {
        return { ok: false, code: 'scope-expired' };
      }
      if (identityKey(scope.plugin) !== identityKey(request.plugin)) {
        return { ok: false, code: 'scope-identity-mismatch' };
      }
      const identity = {
        plugin: { id: request.plugin.id, packageDigest: catalog.digest as `sha256:${string}` },
        requestId: intent.requestId,
        executableId: intent.executableId,
      };
      const binding = processExecutableBinding(requestedExecutable(catalog, intent));
      const launched = await options.ledger.withGrant(
        identity,
        (grant) =>
          launchAuthorized(options, registry, request, catalog, scope, intent, identity, grant),
        binding,
      );
      return launched ?? { ok: false, code: 'grant-missing-or-revoked' };
    },
    async revoke(identity, binding = 'content') {
      await options.ledger.revoke(identity, binding);
      await registry.revoke(grantKey(identity));
    },
    closeScope(scope) {
      return registry.closeScope(scope);
    },
    async dispose() {
      await registry.dispose();
      await options.backend.dispose?.();
    },
  };
}

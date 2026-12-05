import { basename, isAbsolute } from 'node:path';

import type {
  ProcessCwdKindV1,
  ProcessExecutableBindingV1,
  ProcessHealthV1,
  ProcessPermissionsV1,
  ProcessSha256Digest,
  ProcessSignalV1,
} from '@topos/plugin-contract';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginDataScopeIdentity, PluginIdentity } from '../index.js';

export interface ProcessAuthorizationCatalogEntryV1 {
  readonly manifest: ToposPluginManifest;
  readonly source: 'bundled';
  readonly state: string;
  readonly digest: string;
  readonly nativeCapabilities: readonly string[];
}

export interface ProcessExecutableGrantV1 {
  readonly version: 1;
  readonly plugin: { readonly id: string; readonly packageDigest: ProcessSha256Digest };
  readonly capability: 'process';
  readonly requestId: string;
  readonly executableId: string;
  readonly executable:
    | { readonly source: 'packaged'; readonly path: string; readonly sha256: ProcessSha256Digest }
    | { readonly source: 'system'; readonly path: string; readonly sha256: ProcessSha256Digest };
  readonly permissions: ProcessPermissionsV1;
  readonly revision: number;
  readonly auditedAt: string;
}

export type ProcessExecutableGrantDraftV1 = Omit<
  ProcessExecutableGrantV1,
  'revision' | 'auditedAt'
>;

export type ProcessGrantIdentityV1 = Pick<
  ProcessExecutableGrantV1,
  'plugin' | 'requestId' | 'executableId'
>;

export interface ProcessDeploymentCeilingV1 {
  readonly version: 1;
  readonly executables: readonly {
    readonly plugin: { readonly id: string; readonly packageDigest: ProcessSha256Digest };
    readonly requestId: string;
    readonly executableId: string;
    readonly source: 'packaged' | 'system';
    /** 发行方允许的授权绑定方式；清单声明 `entry` 时这里也必须是 `entry`。缺省 `content`。 */
    readonly binding?: ProcessExecutableBindingV1 | undefined;
    readonly permissions: ProcessPermissionsV1;
  }[];
}

type RequestedExecutableV1 = NonNullable<
  NonNullable<ToposPluginManifest['runtime']['nativeCapabilities']>[number]
>['executables'][number];

/**
 * 清单里这个程序的授权绑定方式：`entry` 认授权时记下的启动入口路径，不核对文件内容、不随插件
 * 包摘要失效（但权限须与授权时一致）；其余一律是 `content`。
 */
export function processExecutableBinding(
  requested: RequestedExecutableV1 | undefined,
): ProcessExecutableBindingV1 {
  return requested?.source === 'system' && requested.binding === 'entry' ? 'entry' : 'content';
}

export interface ProcessLaunchIntentV1 {
  readonly pty?: boolean | undefined;
  readonly requestId: string;
  readonly executableId: string;
  readonly args: readonly string[];
  readonly env: {
    readonly inheritKeys: readonly string[];
    readonly literalKeys: readonly string[];
    readonly secretSlots: readonly string[];
  };
  readonly cwdKind: ProcessCwdKindV1;
  readonly network: boolean;
  readonly gui: boolean;
  readonly signals: readonly ProcessSignalV1[];
  readonly readyDeadlineMs: number;
  readonly health: ProcessHealthV1;
  readonly restart: { readonly maxAttempts: number; readonly windowMs: number };
}

export type ObservedProcessExecutableV1 = ProcessExecutableGrantV1['executable'];

export type ProcessAuthorizationResultV1 =
  | {
      readonly ok: true;
      readonly authorized: {
        readonly plugin: PluginIdentity;
        readonly scope: PluginDataScopeIdentity;
        readonly executable: ObservedProcessExecutableV1;
        readonly intent: ProcessLaunchIntentV1;
        readonly grantRevision: number;
      };
    }
  | { readonly ok: false; readonly code: string };

export interface ProcessAuthorizationInputV1 {
  readonly catalog: ProcessAuthorizationCatalogEntryV1;
  readonly deployment: ProcessDeploymentCeilingV1;
  readonly grant?: ProcessExecutableGrantV1 | undefined;
  readonly intent: ProcessLaunchIntentV1;
  readonly observed: ObservedProcessExecutableV1;
  readonly plugin: PluginIdentity;
  readonly scope: PluginDataScopeIdentity;
}

const denied = (code: string): ProcessAuthorizationResultV1 => ({ ok: false, code });
const subset = (actual: readonly string[], allowed: readonly string[]): boolean =>
  actual.every((value) => allowed.includes(value));

function argsAllowed(actual: readonly string[], policy: ProcessPermissionsV1['args']): boolean {
  const bytes = actual.reduce((total, value) => total + Buffer.byteLength(value), 0);
  if (actual.length > policy.maxCount || bytes > policy.maxBytes) {
    return false;
  }
  return policy.fixedPrefixes.some((prefix) => {
    if (!policy.allowTrailing && actual.length !== prefix.length) {
      return false;
    }
    return prefix.every((part, index) => actual[index] === part);
  });
}

function permissionsAllow(intent: ProcessLaunchIntentV1, policy: ProcessPermissionsV1): boolean {
  return (
    (!intent.pty || policy.pty === true) &&
    argsAllowed(intent.args, policy.args) &&
    subset(intent.env.inheritKeys, policy.env.inheritKeys) &&
    subset(intent.env.literalKeys, policy.env.literalKeys) &&
    subset(intent.env.secretSlots, policy.env.secretSlots) &&
    policy.cwd.kinds.includes(intent.cwdKind) &&
    (!intent.network || policy.network) &&
    (!intent.gui || policy.gui) &&
    subset(intent.signals, policy.signals) &&
    intent.readyDeadlineMs > 0 &&
    intent.readyDeadlineMs <= policy.readyDeadlineMs &&
    intent.health === policy.health &&
    intent.restart.maxAttempts <= policy.restart.maxAttempts &&
    intent.restart.windowMs >= policy.restart.windowMs
  );
}

/**
 * 授权身份。内容绑定要求授权签发时的插件包摘要等于当前包；入口绑定不看包摘要，改为要求授权
 * 记下的权限与当前清单逐字段一致——插件升级只要没扩大权限，授权照旧有效。
 */
function identityMatches(
  input: ProcessAuthorizationInputV1,
  requested: RequestedExecutableV1,
): boolean {
  const grant = input.grant;
  const packageMatches =
    processExecutableBinding(requested) === 'entry'
      ? JSON.stringify(grant?.permissions) === JSON.stringify(requested.permissions)
      : grant?.plugin.packageDigest === input.catalog.digest;
  return (
    packageMatches &&
    grant !== undefined &&
    grant.version === 1 &&
    grant.capability === 'process' &&
    input.plugin.id === input.catalog.manifest.id &&
    input.plugin.version === input.catalog.manifest.version &&
    input.plugin.generation > 0 &&
    input.scope.plugin.id === input.plugin.id &&
    input.scope.plugin.version === input.plugin.version &&
    input.scope.plugin.generation === input.plugin.generation &&
    grant.plugin.id === input.catalog.manifest.id &&
    grant.requestId === input.intent.requestId &&
    grant.executableId === input.intent.executableId
  );
}

function executableMatches(
  input: ProcessAuthorizationInputV1,
  requested: RequestedExecutableV1,
): boolean {
  const granted = input.grant?.executable;
  const observed = input.observed;
  if (
    granted === undefined ||
    granted.source !== requested.source ||
    observed.source !== requested.source
  ) {
    return false;
  }
  // 入口绑定只认路径：入口背后的程序文件随自动更新变化，摘要只作审计。
  const contentMatches =
    processExecutableBinding(requested) === 'entry' || granted.sha256 === observed.sha256;
  if (granted.path !== observed.path || !contentMatches) {
    return false;
  }
  if (requested.source === 'packaged') {
    return requested.path === granted.path && requested.sha256 === granted.sha256;
  }
  return (
    isAbsolute(granted.path) &&
    (requested.userSelected === true || requested.commandNames.includes(basename(granted.path)))
  );
}

/** 目录里「这一代正在运行」的两种状态；与宿主 `plugin.call` 的可调用判据一致。 */
const RUNNABLE_CATALOG_STATES: ReadonlySet<string> = new Set(['active', 'degraded']);

/** 只做授权决策；不加载插件、不解析 PATH，也不接触 process backend。 */
export function authorizeProcessLaunch(
  input: ProcessAuthorizationInputV1,
): ProcessAuthorizationResultV1 {
  // `degraded` 仍是在跑的那一代（例如可选依赖缺席，硬切 C3a 起个别插件以可选依赖声明
  // 另一插件）；它与 `active` 一样可调用，进程授权不另起一条更严的判据。
  if (!RUNNABLE_CATALOG_STATES.has(input.catalog.state)) {
    return denied('plugin-inactive');
  }
  if (!input.catalog.nativeCapabilities.includes('process')) {
    return denied('distribution-ineligible');
  }
  const request = input.catalog.manifest.runtime.nativeCapabilities?.find(
    (candidate) => candidate.id === 'process' && candidate.requestId === input.intent.requestId,
  );
  const executable = request?.executables.find(
    (candidate) => candidate.id === input.intent.executableId,
  );
  if (executable === undefined) {
    return denied('manifest-request-missing');
  }
  if (!identityMatches(input, executable)) {
    return denied('grant-missing-or-stale');
  }
  if (!executableMatches(input, executable)) {
    return denied('executable-mismatch');
  }
  const ceiling = input.deployment.executables.find(
    (candidate) =>
      candidate.plugin.id === input.plugin.id &&
      candidate.plugin.packageDigest === input.catalog.digest &&
      candidate.requestId === input.intent.requestId &&
      candidate.executableId === input.intent.executableId &&
      candidate.source === executable.source &&
      // 放宽到入口绑定须发行方同样点头；插件不能单方面放宽。
      (processExecutableBinding(executable) === 'content' || candidate.binding === 'entry'),
  );
  if (input.deployment.version !== 1 || ceiling === undefined) {
    return denied('deployment-denied');
  }
  if (!permissionsAllow(input.intent, executable.permissions)) {
    return denied('manifest-permission-denied');
  }
  if (!permissionsAllow(input.intent, ceiling.permissions)) {
    return denied('deployment-permission-denied');
  }
  if (!permissionsAllow(input.intent, input.grant?.permissions ?? ceiling.permissions)) {
    return denied('grant-permission-denied');
  }
  return {
    ok: true,
    authorized: {
      plugin: input.plugin,
      scope: input.scope,
      executable: input.observed,
      intent: input.intent,
      grantRevision: input.grant?.revision ?? 0,
    },
  };
}

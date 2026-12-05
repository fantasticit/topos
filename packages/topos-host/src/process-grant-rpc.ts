import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import type { ProcessExecutableBindingV1, ProcessPermissionsV1 } from '@topos/plugin-contract';
import {
  createProcessGrantLedger,
  locateUserCommand,
  processExecutableBinding,
  type ProcessExecutableGrantDraftV1,
  type ProcessExecutableGrantV1,
} from '@topos/plugin-node-api/node';

import { HostError } from './errors.js';
import { hostEnvironmentSettled } from './host-environment-settled.js';
import type { ToposHost } from './host.js';
import { hostProcessDeployment, revokeHostProcessGrant } from './host-process-policy-wire.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

interface GrantRequest {
  readonly requestId: string;
  readonly executableId: string;
  readonly command: string;
}

interface GrantOffer extends GrantRequest {
  readonly path: string;
  readonly sha256: `sha256:${string}`;
  /** 授权认什么：`entry` 认入口路径（弹窗据此不展示摘要），`content` 认程序文件与摘要。 */
  readonly binding: ProcessExecutableBindingV1;
  readonly alreadyGranted: boolean;
  readonly cwdKinds: readonly string[];
  readonly network: boolean;
}

interface PendingGrant {
  readonly pluginId: string;
  readonly packageDigest: `sha256:${string}`;
  readonly requests: readonly GrantRequest[];
  readonly offers: readonly GrantOffer[];
  readonly expiresAt: number;
}

const pending = new WeakMap<ToposHost, Map<string, PendingGrant>>();
const MAX_REQUESTS = 8;

function invalid(message: string): never {
  throw new HostError('PROCESS_GRANT_INVALID', message, { rpcCode: -32602 });
}

function requestsOf(value: unknown): readonly GrantRequest[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_REQUESTS) {
    return invalid('程序授权请求数量无效。');
  }
  const requests = value.map((item: unknown) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return invalid('程序授权请求格式无效。');
    }
    const row = item as Record<string, unknown>;
    if (
      Object.keys(row).length !== 3 ||
      typeof row.requestId !== 'string' ||
      typeof row.executableId !== 'string' ||
      typeof row.command !== 'string' ||
      !row.requestId ||
      !row.executableId ||
      !row.command ||
      row.command.includes('\0')
    ) {
      return invalid('程序授权请求内容无效。');
    }
    return {
      requestId: row.requestId,
      executableId: row.executableId,
      command: row.command,
    };
  });
  const keys = requests.map((item) => `${item.requestId}\0${item.executableId}`);
  if (new Set(keys).size !== keys.length) {
    return invalid('程序授权请求重复。');
  }
  return requests;
}

/**
 * 按命令名找程序与插件执行共用 `locateUserCommand` 的口径（PATH 加通用用户安装落点）。
 * 内容绑定按解开后的程序文件记录；入口绑定记命中的入口路径本身，与执行时的解析一致。
 * 两种都记下当时的摘要（入口绑定只作审计）。冷启动时先等宿主回填完用户 shell 的 `PATH`。
 */
async function resolveExecutable(
  host: ToposHost,
  command: string,
  binding: ProcessExecutableBindingV1,
): Promise<{
  readonly path: string;
  readonly sha256: `sha256:${string}`;
}> {
  await hostEnvironmentSettled(host);
  let candidates: string[] = [];
  if (path.isAbsolute(command)) {
    candidates = [command];
  } else {
    const env = { ...host.env, HOME: host.env.HOME ?? homedir() };
    const found = await locateUserCommand(command, env);
    candidates = found === undefined ? [] : [found];
  }
  for (const candidate of candidates) {
    try {
      const absolute = binding === 'entry' ? candidate : await realpath(candidate);
      // `stat` 与 `readFile` 都跟随符号链接：入口指向的须是带执行位的普通文件。
      const metadata = await stat(absolute);
      if (!metadata.isFile() || (metadata.mode & 0o111) === 0) {
        continue;
      }
      const sha256 = `sha256:${createHash('sha256')
        .update(await readFile(absolute))
        .digest('hex')}` as const;
      return { path: absolute, sha256 };
    } catch {
      // 继续查找 PATH 中的下一个候选程序。
    }
  }
  // 与「请求无效」分开：找不到程序是用户可以去安装后重试的状态，界面需要据此区分。
  throw new HostError('PROCESS_EXECUTABLE_NOT_FOUND', '未找到可执行程序。请检查程序路径后重试。', {
    rpcCode: -32602,
  });
}

function declarationOf(host: ToposHost, pluginId: string, request: GrantRequest) {
  const entry = pluginCatalogOf(host).find((item) => item.manifest.id === pluginId);
  if (
    entry === undefined ||
    (entry.state !== 'active' && entry.state !== 'degraded') ||
    entry.source !== 'bundled' ||
    !entry.nativeCapabilities.includes('process') ||
    !/^sha256:[a-f0-9]{64}$/u.test(entry.digest)
  ) {
    return invalid('插件当前不能申请本机程序授权。');
  }
  const executable = entry.manifest.runtime.nativeCapabilities
    ?.find((item) => item.id === 'process' && item.requestId === request.requestId)
    ?.executables.find((item) => item.id === request.executableId);
  const binding = processExecutableBinding(executable);
  // 与执行时的判定一致：入口绑定须部署上限同样声明。
  const ceiling = hostProcessDeployment(host)?.executables.find(
    (item) =>
      item.plugin.id === pluginId &&
      item.plugin.packageDigest === entry.digest &&
      item.requestId === request.requestId &&
      item.executableId === request.executableId &&
      item.source === 'system' &&
      (binding === 'content' || item.binding === 'entry'),
  );
  if (executable?.source !== 'system' || ceiling === undefined) {
    return invalid('该程序尚未列入应用发行权限，请更新应用后重试。');
  }
  if (path.isAbsolute(request.command) && executable.userSelected !== true) {
    return invalid('该程序不允许手动指定路径。');
  }
  if (!path.isAbsolute(request.command) && !executable.commandNames.includes(request.command)) {
    return invalid('程序名称不在插件声明范围内。');
  }
  if (JSON.stringify(executable.permissions) !== JSON.stringify(ceiling.permissions)) {
    return invalid('程序权限与发行版本不一致，请更新应用后重试。');
  }
  return { entry, executable, ceiling, binding };
}

/** 已有授权是否覆盖这次预览：路径与权限一致；内容绑定还要摘要一致。 */
function covers(
  existing: ProcessExecutableGrantV1 | undefined,
  resolved: { readonly path: string; readonly sha256: string },
  permissions: ProcessPermissionsV1,
  binding: ProcessExecutableBindingV1,
): boolean {
  return (
    existing?.executable.path === resolved.path &&
    (binding === 'entry' || existing.executable.sha256 === resolved.sha256) &&
    JSON.stringify(existing.permissions) === JSON.stringify(permissions)
  );
}

export async function previewProcessGrants(
  host: ToposHost,
  pluginId: string,
  rawRequests: unknown,
): Promise<{ readonly token: string; readonly offers: readonly GrantOffer[] }> {
  const requests = requestsOf(rawRequests);
  const ledger = createProcessGrantLedger(host.process.docs);
  const offers = await Promise.all(
    requests.map(async (request) => {
      const { entry, executable, binding } = declarationOf(host, pluginId, request);
      const resolved = await resolveExecutable(host, request.command, binding);
      const existing = await ledger.find(
        {
          plugin: { id: pluginId, packageDigest: entry.digest as `sha256:${string}` },
          requestId: request.requestId,
          executableId: request.executableId,
        },
        binding,
      );
      return {
        ...request,
        ...resolved,
        binding,
        cwdKinds: executable.permissions.cwd.kinds,
        network: executable.permissions.network,
        alreadyGranted: covers(existing, resolved, executable.permissions, binding),
      };
    }),
  );
  const digest = pluginCatalogOf(host).find((item) => item.manifest.id === pluginId)?.digest;
  if (digest === undefined || !/^sha256:[a-f0-9]{64}$/u.test(digest)) {
    return invalid('插件身份已变化，请重新打开配置后重试。');
  }
  if (offers.every((offer) => offer.alreadyGranted)) {
    return { token: '', offers };
  }
  const token = randomUUID();
  const table = pending.get(host) ?? new Map<string, PendingGrant>();
  for (const [oldToken, oldOffer] of table) {
    if (oldOffer.expiresAt < Date.now()) {
      table.delete(oldToken);
    }
  }
  if (table.size >= 32) {
    return invalid('待确认的程序授权过多，请稍后重试。');
  }
  table.set(token, {
    pluginId,
    packageDigest: digest as `sha256:${string}`,
    requests,
    offers,
    expiresAt: Date.now() + 120_000,
  });
  pending.set(host, table);
  return { token, offers };
}

/**
 * 撤销**调用方插件自己**声明的进程授权：插件身份由平台给（界面所属插件），请求只说哪份请求、
 * 哪个程序。只收清单里声明过的组合；没有授权时什么也不做（幂等）。撤销收窄权限，不弹确认。
 */
export async function revokeProcessGrants(
  host: ToposHost,
  pluginId: string,
  rawRequests: unknown,
): Promise<void> {
  if (
    !Array.isArray(rawRequests) ||
    rawRequests.length === 0 ||
    rawRequests.length > MAX_REQUESTS
  ) {
    return invalid('程序授权请求数量无效。');
  }
  const entry = pluginCatalogOf(host).find((item) => item.manifest.id === pluginId);
  if (entry === undefined || !/^sha256:[a-f0-9]{64}$/u.test(entry.digest)) {
    return invalid('程序授权请求内容无效。');
  }
  const identities = rawRequests.map((item: unknown) => {
    const row = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    const declared =
      Object.keys(row).length === 2 &&
      typeof row.requestId === 'string' &&
      typeof row.executableId === 'string' &&
      entry.manifest.runtime.nativeCapabilities
        ?.find((request) => request.id === 'process' && request.requestId === row.requestId)
        ?.executables.some((executable) => executable.id === row.executableId) === true;
    if (!declared) {
      return invalid('程序授权请求内容无效。');
    }
    return {
      plugin: { id: pluginId, packageDigest: entry.digest as `sha256:${string}` },
      requestId: row.requestId as string,
      executableId: row.executableId as string,
    };
  });
  for (const identity of identities) {
    await revokeHostProcessGrant(host, identity);
  }
}

export function cancelProcessGrants(host: ToposHost, token: string): void {
  pending.get(host)?.delete(token);
}

export async function confirmProcessGrants(host: ToposHost, token: string): Promise<void> {
  const table = pending.get(host);
  const offer = table?.get(token);
  table?.delete(token);
  if (offer === undefined || offer.expiresAt < Date.now()) {
    return invalid('程序授权确认已过期，请重新检查。');
  }
  const ledger = createProcessGrantLedger(host.process.docs);
  // 全部程序先复核完，再对账本写入；单个程序变化不留下半套新授权。
  const grants = await Promise.all(
    offer.requests.map(async (request, index) => {
      const { entry, executable, binding } = declarationOf(host, offer.pluginId, request);
      const expected = offer.offers[index]!;
      const resolved = await resolveExecutable(host, request.command, binding);
      if (
        entry.digest !== offer.packageDigest ||
        binding !== expected.binding ||
        resolved.path !== expected.path ||
        (binding === 'content' && resolved.sha256 !== expected.sha256)
      ) {
        return invalid('程序或插件在确认期间发生变化，请重新检查并授权。');
      }
      const draft: ProcessExecutableGrantDraftV1 = {
        version: 1,
        plugin: { id: offer.pluginId, packageDigest: offer.packageDigest },
        capability: 'process',
        requestId: request.requestId,
        executableId: request.executableId,
        executable: { source: 'system', ...resolved },
        permissions: executable.permissions,
      };
      return { draft, binding };
    }),
  );
  for (const { draft, binding } of grants) {
    const identity = {
      plugin: draft.plugin,
      requestId: draft.requestId,
      executableId: draft.executableId,
    };
    const previous = await ledger.find(identity, binding);
    if (covers(previous, draft.executable, draft.permissions, binding)) {
      continue;
    }
    // 入口绑定撤掉所有包摘要下的旧授权，旧摘要的孤儿授权不会在之后复活。
    if (previous !== undefined) {
      await ledger.revoke(identity, binding);
    }
    await ledger.issue(draft, await ledger.revision());
  }
}

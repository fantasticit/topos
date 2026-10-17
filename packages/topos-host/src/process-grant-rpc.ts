import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import {
  createProcessGrantLedger,
  type ProcessExecutableGrantDraftV1,
} from '@topos/plugin-node-api/node';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { hostProcessDeployment } from './host-process-policy-wire.js';
import { pluginCatalogOf } from './plugin-catalog-rpc.js';

interface GrantRequest {
  readonly requestId: string;
  readonly executableId: string;
  readonly command: string;
}

interface GrantOffer extends GrantRequest {
  readonly path: string;
  readonly sha256: `sha256:${string}`;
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

async function resolveExecutable(
  command: string,
  pathValue: string | undefined,
  userHome: string | undefined,
): Promise<{
  readonly path: string;
  readonly sha256: `sha256:${string}`;
}> {
  let candidates: string[] = [];
  if (path.isAbsolute(command)) {
    candidates = [command];
  } else if (!command.includes('/') && !command.includes('\\')) {
    const directories = (pathValue ?? '').split(path.delimiter).filter(Boolean);
    directories.push(path.join(userHome ?? homedir(), '.local', 'bin'));
    if (process.platform === 'darwin') {
      directories.push('/opt/homebrew/bin', '/usr/local/bin');
      if (command === 'codex') {
        candidates.push(
          '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
        );
      }
    }
    candidates.unshift(...directories.map((part) => path.join(part, command)));
  }
  for (const candidate of candidates) {
    try {
      const absolute = await realpath(candidate);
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
  return invalid('未找到可执行程序。请检查程序路径后重试。');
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
  const ceiling = hostProcessDeployment(host)?.executables.find(
    (item) =>
      item.plugin.id === pluginId &&
      item.plugin.packageDigest === entry.digest &&
      item.requestId === request.requestId &&
      item.executableId === request.executableId &&
      item.source === 'system',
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
  return { entry, executable, ceiling };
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
      const { entry, executable } = declarationOf(host, pluginId, request);
      const resolved = await resolveExecutable(request.command, host.env.PATH, host.env.HOME);
      const existing = await ledger.find({
        plugin: { id: pluginId, packageDigest: entry.digest as `sha256:${string}` },
        requestId: request.requestId,
        executableId: request.executableId,
      });
      return {
        ...request,
        ...resolved,
        cwdKinds: executable.permissions.cwd.kinds,
        network: executable.permissions.network,
        alreadyGranted:
          existing?.executable.path === resolved.path &&
          existing.executable.sha256 === resolved.sha256 &&
          JSON.stringify(existing.permissions) === JSON.stringify(executable.permissions),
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
    offer.requests.map(async (request, index): Promise<ProcessExecutableGrantDraftV1> => {
      const { entry, executable } = declarationOf(host, offer.pluginId, request);
      const expected = offer.offers[index]!;
      const resolved = await resolveExecutable(request.command, host.env.PATH, host.env.HOME);
      if (
        entry.digest !== offer.packageDigest ||
        resolved.path !== expected.path ||
        resolved.sha256 !== expected.sha256
      ) {
        return invalid('程序或插件在确认期间发生变化，请重新检查并授权。');
      }
      return {
        version: 1,
        plugin: { id: offer.pluginId, packageDigest: offer.packageDigest },
        capability: 'process',
        requestId: request.requestId,
        executableId: request.executableId,
        executable: { source: 'system', ...resolved },
        permissions: executable.permissions,
      };
    }),
  );
  for (const grant of grants) {
    const identity = {
      plugin: grant.plugin,
      requestId: grant.requestId,
      executableId: grant.executableId,
    };
    const previous = await ledger.find(identity);
    if (
      previous?.executable.path === grant.executable.path &&
      previous.executable.sha256 === grant.executable.sha256 &&
      JSON.stringify(previous.permissions) === JSON.stringify(grant.permissions)
    ) {
      continue;
    }
    if (previous !== undefined) {
      await ledger.revoke(identity);
    }
    await ledger.issue(grant, await ledger.revision());
  }
}

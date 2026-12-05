import type { DocStore } from '@topos/core';
import { parseProcessPermissionsV1, type ProcessExecutableBindingV1 } from '@topos/plugin-contract';
import { isAbsolute } from 'node:path';

import type {
  ProcessExecutableGrantDraftV1,
  ProcessExecutableGrantV1,
  ProcessGrantIdentityV1,
} from './process-policy-broker.js';

/** 两个组合根共用的持久授权账本键。 */
export const PROCESS_GRANT_LEDGER_KEY = 'users/plugin-native-grants.json';

interface ProcessGrantLedgerDocumentV1 {
  readonly version: 1;
  readonly revision: number;
  readonly grants: readonly ProcessExecutableGrantV1[];
}

const objectOf = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const wanted = [...expected].sort();
  const actual = Object.keys(value).sort();
  return actual.length === wanted.length && actual.every((key, index) => key === wanted[index]);
}

function executablePathValid(source: unknown, value: unknown): boolean {
  if (typeof value !== 'string' || value === '') {
    return false;
  }
  if (source === 'system') {
    return isAbsolute(value);
  }
  const segments = value.split('/');
  return (
    source === 'packaged' &&
    !isAbsolute(value) &&
    !value.includes('\\') &&
    !segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  );
}

function parseGrant(value: unknown): ProcessExecutableGrantV1 {
  const grant = objectOf(value);
  if (
    grant === undefined ||
    !exactKeys(grant, [
      'version',
      'plugin',
      'capability',
      'requestId',
      'executableId',
      'executable',
      'permissions',
      'revision',
      'auditedAt',
    ])
  ) {
    throw new Error('grant shape');
  }
  const plugin = objectOf(grant.plugin);
  const executable = objectOf(grant.executable);
  const valid = [
    grant.version === 1,
    grant.capability === 'process',
    typeof grant.requestId === 'string',
    typeof grant.executableId === 'string',
    typeof grant.revision === 'number',
    Number.isSafeInteger(grant.revision),
    typeof grant.revision === 'number' && grant.revision > 0,
    typeof grant.auditedAt === 'string' && Number.isFinite(Date.parse(grant.auditedAt)),
    plugin !== undefined && exactKeys(plugin, ['id', 'packageDigest']),
    typeof plugin?.id === 'string',
    /^sha256:[a-f0-9]{64}$/u.test(String(plugin?.packageDigest)),
    executable !== undefined && exactKeys(executable, ['source', 'path', 'sha256']),
    executable?.source === 'packaged' || executable?.source === 'system',
    executablePathValid(executable?.source, executable?.path),
    /^sha256:[a-f0-9]{64}$/u.test(String(executable?.sha256)),
  ].every(Boolean);
  if (!valid) {
    throw new Error('grant value');
  }
  if (
    String(grant.requestId).trim() === '' ||
    String(grant.executableId).trim() === '' ||
    String(plugin?.id).trim() === ''
  ) {
    throw new Error('grant identity');
  }
  parseProcessPermissionsV1(grant.permissions, 'processGrant.permissions');
  return grant as unknown as ProcessExecutableGrantV1;
}

function parseDocument(raw: string | null): ProcessGrantLedgerDocumentV1 {
  if (raw === null) {
    return { version: 1, revision: 0, grants: [] };
  }
  try {
    const value = objectOf(JSON.parse(raw));
    if (
      value === undefined ||
      !exactKeys(value, ['version', 'revision', 'grants']) ||
      value.version !== 1 ||
      typeof value.revision !== 'number' ||
      !Number.isSafeInteger(value.revision) ||
      value.revision < 0 ||
      !Array.isArray(value.grants)
    ) {
      throw new Error('shape');
    }
    const grants = value.grants.map(parseGrant);
    const identities = grants.map(
      (grant) =>
        `${grant.plugin.id}\0${grant.plugin.packageDigest}\0${grant.requestId}\0${grant.executableId}`,
    );
    if (new Set(identities).size !== identities.length) {
      throw new Error('duplicate grant identity');
    }
    return { version: 1, revision: value.revision, grants };
  } catch (error: unknown) {
    throw new Error(`process 授权账本无效，已 fail-closed：${String(error)}`);
  }
}

const sameGrant = (
  left: Pick<ProcessExecutableGrantV1, 'plugin' | 'requestId' | 'executableId'>,
  right: Pick<ProcessExecutableGrantV1, 'plugin' | 'requestId' | 'executableId'>,
  binding: ProcessExecutableBindingV1 = 'content',
): boolean =>
  left.plugin.id === right.plugin.id &&
  (binding === 'entry' || left.plugin.packageDigest === right.plugin.packageDigest) &&
  left.requestId === right.requestId &&
  left.executableId === right.executableId;

/**
 * 按绑定方式取授权：内容绑定按包摘要精确匹配；入口绑定不看包摘要，同一插件、请求、程序下取
 * revision 最大（最新签发）的那条。账本格式不变。
 */
function grantOf(
  grants: readonly ProcessExecutableGrantV1[],
  identity: ProcessGrantIdentityV1,
  binding: ProcessExecutableBindingV1,
): ProcessExecutableGrantV1 | undefined {
  let latest: ProcessExecutableGrantV1 | undefined;
  for (const grant of grants) {
    if (sameGrant(grant, identity, binding) && grant.revision > (latest?.revision ?? 0)) {
      latest = grant;
    }
  }
  return latest;
}

/**
 * 进程授权账本。`binding` 缺省 `content`；传 `entry` 时查找、启动与撤销都不看插件包摘要，
 * 撤销会删掉该插件、请求、程序下所有包摘要的授权，旧摘要的孤儿授权不会在之后复活。
 */
export interface ProcessGrantLedger {
  revision(): Promise<number>;
  find(
    identity: ProcessGrantIdentityV1,
    binding?: ProcessExecutableBindingV1,
  ): Promise<ProcessExecutableGrantV1 | undefined>;
  issue(
    grant: ProcessExecutableGrantDraftV1,
    expectedRevision: number,
  ): Promise<ProcessExecutableGrantV1>;
  revoke(identity: ProcessGrantIdentityV1, binding?: ProcessExecutableBindingV1): Promise<void>;
  withGrant<T>(
    identity: ProcessGrantIdentityV1,
    task: (grant: ProcessExecutableGrantV1) => Promise<T>,
    binding?: ProcessExecutableBindingV1,
  ): Promise<T | undefined>;
}

export function createProcessGrantLedger(
  docs: DocStore,
  now: () => Date = () => new Date(),
): ProcessGrantLedger {
  if (docs.runExclusive === undefined) {
    throw new Error('process 授权账本要求 DocStore.runExclusive；缺失时 fail-closed。');
  }
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    return docs.runExclusive!(PROCESS_GRANT_LEDGER_KEY, task);
  };
  const mutate = (
    change: (
      grants: readonly ProcessExecutableGrantV1[],
      revision: number,
    ) => readonly ProcessExecutableGrantV1[],
  ): Promise<void> =>
    exclusive(async () => {
      const current = parseDocument(await docs.read(PROCESS_GRANT_LEDGER_KEY));
      const revision = current.revision + 1;
      const next = {
        version: 1 as const,
        revision,
        grants: change(current.grants, revision),
      };
      await docs.write(PROCESS_GRANT_LEDGER_KEY, JSON.stringify(next));
    });
  return {
    revision: async () => parseDocument(await docs.read(PROCESS_GRANT_LEDGER_KEY)).revision,
    find: async (identity, binding = 'content') =>
      grantOf(parseDocument(await docs.read(PROCESS_GRANT_LEDGER_KEY)).grants, identity, binding),
    issue: (draft, expectedRevision) =>
      exclusive(async () => {
        const current = parseDocument(await docs.read(PROCESS_GRANT_LEDGER_KEY));
        if (current.revision !== expectedRevision) {
          throw new Error('process grant document revision 冲突，已 fail-closed。');
        }
        if (current.grants.some((item) => sameGrant(item, draft))) {
          throw new Error('process grant 重复授权，已 fail-closed；请先撤权再重新授权。');
        }
        const revision = current.revision + 1;
        const issued = parseGrant({
          ...draft,
          revision,
          auditedAt: now().toISOString(),
        });
        await docs.write(
          PROCESS_GRANT_LEDGER_KEY,
          JSON.stringify({
            version: 1,
            revision,
            grants: [...current.grants, issued],
          }),
        );
        return issued;
      }),
    revoke: (identity, binding = 'content') =>
      mutate((grants) => grants.filter((grant) => !sameGrant(grant, identity, binding))),
    withGrant: (identity, task, binding = 'content') =>
      exclusive(async () => {
        const grant = grantOf(
          parseDocument(await docs.read(PROCESS_GRANT_LEDGER_KEY)).grants,
          identity,
          binding,
        );
        return grant === undefined ? undefined : task(grant);
      }),
  };
}

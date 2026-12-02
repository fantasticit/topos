import { constants } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
import { LocalSnapshots } from './local-snapshots.js';
import {
  verifyReleaseManifest,
  type ReleaseTrustPolicy,
  type VerifiedRelease,
} from './release-manifest.js';
import {
  objectOf,
  onlyKeys,
  revisionOf,
  requireRevision,
  readLocalDocument,
  updateLocalDocument,
} from './local-document.js';

const FILE = 'desktop-update-preparation.json';
export interface LocalUpdateAccess {
  /** 原生选择器负责令牌归属；渲染进程不能传任意路径。 */
  resolve(fileToken: string, owner: object): Promise<string>;
}
export interface UpdateReadinessAccess {
  /** 仅适配统一忙碌查询，不另行推断运行或草稿状态。 */
  blockers(): Promise<readonly string[]>;
}
interface Candidate {
  path: string;
  sha256: string;
  bytes: number;
  fingerprint: string;
  verified?: { release: VerifiedRelease; trust: ReleaseTrustPolicy };
}
interface Preparation {
  schemaVersion: 1;
  revision: number;
  schedule: 'none' | 'when-idle';
  candidate: { candidateId: string; sha256: string; bytes: number } | null;
}
const trusts = new WeakMap<ToposHost, ReleaseTrustPolicy>();
/** 由发行组合根安装固定公钥；不接受控制面提供信任根。 */
export function installLocalUpdateTrust(host: ToposHost, policy: ReleaseTrustPolicy): void {
  trusts.set(host, { ...policy, keys: new Map(policy.keys) });
}
const accesses = new WeakMap<ToposHost, LocalUpdateAccess>();
const readiness = new WeakMap<ToposHost, UpdateReadinessAccess>();
const stores = new WeakMap<ToposHost, LocalSnapshots<Candidate>>();
export function installLocalUpdateAccess(host: ToposHost, access: LocalUpdateAccess) {
  accesses.set(host, access);
}
export function installUpdateReadinessAccess(host: ToposHost, access: UpdateReadinessAccess) {
  readiness.set(host, access);
}
function storeOf(host: ToposHost) {
  let store = stores.get(host);
  if (store === undefined) {
    store = new LocalSnapshots();
    stores.set(host, store);
  }
  return store;
}
function fingerprint(info: {
  dev: number;
  ino: number;
  size: number;
  mtimeMs: number;
  ctimeMs: number;
}) {
  return JSON.stringify([info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs]);
}
async function inspectBytes(
  source: string,
  signal?: AbortSignal,
): Promise<Omit<Candidate, 'path'>> {
  signal?.throwIfAborted();
  const file = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size === 0 || before.size > 4 * 1024 ** 3) {
      throw new HostError(
        'UPDATE_FILE_UNSUPPORTED',
        '所选安装包不是受支持的普通文件。请重新选择本地安装包。',
      );
    }
    const hash = createHash('sha256');
    const buffer = Buffer.alloc(128 * 1024);
    let bytes = 0;
    for (;;) {
      signal?.throwIfAborted();
      const read = await file.read(buffer, 0, buffer.length, bytes);
      if (read.bytesRead === 0) {
        break;
      }
      bytes += read.bytesRead;
      if (bytes > before.size) {
        throw new HostError('UPDATE_FILE_CHANGED', '安装包在检查期间发生变化。请重新检查。');
      }
      hash.update(buffer.subarray(0, read.bytesRead));
    }
    const after = await file.stat();
    if (
      bytes !== before.size ||
      fingerprint(before) !== fingerprint(after) ||
      fingerprint(await stat(source)) !== fingerprint(after)
    ) {
      throw new HostError('UPDATE_FILE_CHANGED', '安装包在检查期间发生变化。请重新检查。');
    }
    signal?.throwIfAborted();
    return { bytes, sha256: hash.digest('hex'), fingerprint: fingerprint(after) };
  } finally {
    await file.close();
  }
}

/** 本轮没有可信验证器或安装器；读取字节绝不执行选中的文件。 */
export async function inspectLocalUpdate(host: ToposHost, fileToken: string, signal?: AbortSignal) {
  const access = accesses.get(host);
  if (access === undefined) {
    throw new HostError(
      'UPDATE_FILE_SELECTION_UNAVAILABLE',
      '本地安装包选择暂不可用。请恢复桌面连接后重试。',
    );
  }
  const source = await access.resolve(fileToken, signal ?? host);
  const inspected = await inspectBytes(source, signal);
  const candidateId = storeOf(host).put(signal ?? host, { path: source, ...inspected });
  return {
    schemaVersion: 1,
    candidateId,
    version: null,
    platform: null,
    arch: null,
    bytes: inspected.bytes,
    sha256: inspected.sha256,
    integrity: 'checked',
    authenticity: 'unavailable',
    compatibility: 'unknown',
    installer: 'unavailable',
    state: 'inspected-blocked',
  };
}
export async function verifyLocalUpdate(
  host: ToposHost,
  candidateId: string,
  envelope: unknown,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  const policy = trusts.get(host);
  if (policy === undefined) {
    throw new HostError(
      'UPDATE_TRUST_UNAVAILABLE',
      '当前发行未配置可信签名验证，请保留安装包并等待发行方提供验证配置。',
    );
  }
  const candidate = storeOf(host).get(signal ?? host, candidateId);
  const actual = await inspectBytes(candidate.path, signal);
  if (actual.sha256 !== candidate.sha256 || actual.fingerprint !== candidate.fingerprint) {
    throw new HostError('UPDATE_FILE_CHANGED', '安装包已经变化，请重新选择并检查。');
  }
  const release = verifyReleaseManifest(envelope, policy, actual);
  signal?.throwIfAborted();
  candidate.verified = { release, trust: policy };
  return {
    candidateId,
    ...release,
    authenticity: 'verified',
    compatibility: 'verified',
    installer: 'unavailable',
    state: 'verified-blocked',
  };
}
const initial = (): Preparation => ({
  schemaVersion: 1,
  revision: 0,
  schedule: 'none',
  candidate: null,
});
function preparationOf(raw: unknown): Preparation {
  const item = objectOf(raw);
  onlyKeys(item, ['schemaVersion', 'revision', 'schedule', 'candidate']);
  if (item.schemaVersion !== 1 || !['none', 'when-idle'].includes(item.schedule as string)) {
    throw new Error('更新准备格式无效');
  }
  let candidate: Preparation['candidate'] = null;
  if (item.candidate !== null) {
    const ref = objectOf(item.candidate);
    onlyKeys(ref, ['candidateId', 'sha256', 'bytes']);
    if (
      typeof ref.candidateId !== 'string' ||
      typeof ref.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(ref.sha256) ||
      !Number.isSafeInteger(ref.bytes) ||
      Number(ref.bytes) <= 0
    ) {
      throw new Error('更新候选引用无效');
    }
    candidate = { candidateId: ref.candidateId, sha256: ref.sha256, bytes: ref.bytes as number };
  }
  return {
    schemaVersion: 1,
    revision: revisionOf(item.revision),
    schedule: item.schedule as Preparation['schedule'],
    candidate,
  };
}
async function blockersFor(host: ToposHost, preparation: Preparation, owner: object) {
  const blockers = ['installer-unavailable'];
  let verified = false;
  if (preparation.candidate !== null) {
    try {
      const candidate = storeOf(host).get(owner, preparation.candidate.candidateId);
      verified = candidate.verified?.trust === trusts.get(host) && candidate.verified !== undefined;
      if (fingerprint(await stat(candidate.path)) !== candidate.fingerprint) {
        blockers.push('reinspection-required');
      }
    } catch {
      blockers.push('reinspection-required');
    }
  }
  try {
    const access = readiness.get(host);
    if (access === undefined) {
      blockers.push('restart-readiness-unavailable');
    } else {
      blockers.push(...(await access.blockers()));
    }
  } catch {
    blockers.push('restart-readiness-unavailable');
  }
  if (!verified) {
    blockers.push('authenticity-unavailable', 'compatibility-unknown');
  }
  return [...new Set(blockers)];
}
export async function readUpdatePreparation(host: ToposHost, signal?: AbortSignal) {
  const preparation = await readLocalDocument(host, FILE, preparationOf, initial);
  return {
    ...preparation,
    status: preparation.schedule === 'none' ? 'not-scheduled' : 'blocked',
    blockers: await blockersFor(host, preparation, signal ?? host),
  };
}
export async function scheduleUpdatePreparation(
  host: ToposHost,
  raw: Record<string, unknown>,
  signal?: AbortSignal,
) {
  onlyKeys(raw, ['revision', 'candidateId', 'schedule']);
  const revision = revisionOf(raw.revision);
  if (typeof raw.candidateId !== 'string' || raw.schedule !== 'when-idle') {
    throw new HostError('INVALID_PARAMS', '更新准备信息无效。请重新检查安装包后重试。');
  }
  const candidateId = raw.candidateId;
  const candidate = storeOf(host).get(signal ?? host, candidateId);
  const inspected = await inspectBytes(candidate.path, signal);
  if (inspected.sha256 !== candidate.sha256) {
    throw new HostError('UPDATE_FILE_CHANGED', '安装包已经变化。请重新检查后保存准备意图。');
  }
  await updateLocalDocument(host, FILE, preparationOf, initial, (current) => {
    requireRevision(current.revision, revision);
    return {
      schemaVersion: 1 as const,
      revision: current.revision + 1,
      schedule: 'when-idle' as const,
      candidate: { candidateId, sha256: candidate.sha256, bytes: candidate.bytes },
    };
  });
  return readUpdatePreparation(host, signal);
}
export async function cancelUpdatePreparation(host: ToposHost, raw: Record<string, unknown>) {
  onlyKeys(raw, ['revision']);
  const revision = revisionOf(raw.revision);
  return updateLocalDocument(host, FILE, preparationOf, initial, (current) => {
    requireRevision(current.revision, revision);
    return { ...initial(), revision: current.revision + 1 };
  });
}

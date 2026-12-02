import path from 'node:path';
import { stat } from 'node:fs/promises';
import type { ToposHost } from '../host.js';
import { HostError } from '../errors.js';
import { objectOf, onlyKeys, readLocalDocument, updateLocalDocument } from '../local-document.js';
import { daemonLogPath, HEALTH_LOG_MAX_BYTES } from '../health/log.js';

const POLICY_FILE = 'desktop-diagnostics-policy.json';
const EVENTS_FILE = 'desktop-diagnostics-events.json';
const PENDING_FILE = 'desktop-diagnostics-pending.json';
interface LogPolicy {
  schemaVersion: 1;
  debugEnabled: boolean;
  prepareAfterCrash: boolean;
}
interface Activity {
  at: number;
  code: 'prepared' | 'exported';
  bytes: number;
}
interface Activities {
  schemaVersion: 1;
  entries: Activity[];
}
interface PendingCrash {
  schemaVersion: 1;
  observedAt: number;
  reasonCode: 'host-exited-abnormally' | 'startup-failed';
}
export interface DiagnosticLogAccess {
  readonly crashObservationAvailable: boolean;
  locations(): Promise<
    readonly { key: string; path: string | null; available: boolean; rotation: string }[]
  >;
}
const accesses = new WeakMap<ToposHost, DiagnosticLogAccess>();
export function installDiagnosticLogAccess(host: ToposHost, access: DiagnosticLogAccess) {
  accesses.set(host, access);
}
const initial = (): LogPolicy => ({
  schemaVersion: 1,
  debugEnabled: false,
  prepareAfterCrash: false,
});
function policyOf(raw: unknown): LogPolicy {
  const item = objectOf(raw);
  onlyKeys(item, ['schemaVersion', 'debugEnabled', 'prepareAfterCrash']);
  if (
    item.schemaVersion !== 1 ||
    typeof item.debugEnabled !== 'boolean' ||
    typeof item.prepareAfterCrash !== 'boolean'
  ) {
    throw new Error('日志设置格式无效');
  }
  return {
    schemaVersion: 1,
    debugEnabled: item.debugEnabled,
    prepareAfterCrash: item.prepareAfterCrash,
  };
}
function activitiesOf(raw: unknown): Activities {
  const item = objectOf(raw);
  if (item.schemaVersion !== 1 || !Array.isArray(item.entries) || item.entries.length > 100) {
    throw new Error('诊断记录格式无效');
  }
  const entries = item.entries.map((rawEntry) => {
    const entry = objectOf(rawEntry);
    if (
      !['prepared', 'exported'].includes(entry.code as string) ||
      !Number.isFinite(entry.at) ||
      !Number.isSafeInteger(entry.bytes) ||
      Number(entry.bytes) < 0
    ) {
      throw new Error('诊断记录无效');
    }
    return {
      at: entry.at as number,
      code: entry.code as Activity['code'],
      bytes: entry.bytes as number,
    };
  });
  return { schemaVersion: 1, entries };
}
export async function readLogPolicy(host: ToposHost) {
  const desired = await readLocalDocument(host, POLICY_FILE, policyOf, initial);
  const crashAvailable = accesses.get(host)?.crashObservationAvailable === true;
  return {
    desired,
    effective: {
      debugEnabled: desired.debugEnabled,
      prepareAfterCrash: desired.prepareAfterCrash && crashAvailable,
    },
    capabilities: {
      debug: 'available',
      crashObservation: crashAvailable ? 'available' : 'unavailable',
    },
  };
}
export async function updateLogPolicy(host: ToposHost, raw: Record<string, unknown>) {
  onlyKeys(raw, ['debugEnabled', 'prepareAfterCrash']);
  const next = policyOf({ ...raw, schemaVersion: 1 });
  if (next.prepareAfterCrash && accesses.get(host)?.crashObservationAvailable !== true) {
    throw new HostError(
      'CRASH_OBSERVATION_UNAVAILABLE',
      '当前无法可靠识别异常退出。请恢复桌面连接后再启用诊断准备。',
    );
  }
  await updateLocalDocument(host, POLICY_FILE, policyOf, initial, () => next);
  return readLogPolicy(host);
}

/** 本用户的有限结构化留痕，不改变共享stderr等级，不记录请求正文。 */
export async function recordDiagnosticActivity(
  host: ToposHost,
  code: Activity['code'],
  bytes: number,
) {
  if (!(await readLogPolicy(host)).effective.debugEnabled) {
    return;
  }
  if (!['prepared', 'exported'].includes(code) || !Number.isSafeInteger(bytes) || bytes < 0) {
    return;
  }
  await updateLocalDocument<Activities>(
    host,
    EVENTS_FILE,
    activitiesOf,
    () => ({ schemaVersion: 1, entries: [] }),
    (current) => ({
      schemaVersion: 1 as const,
      entries: [...current.entries.slice(-99), { at: Date.now(), code, bytes }],
    }),
  );
}

/** 仅给原生异常观测 owner 使用；普通连接断开不调用此入口。 */
export async function recordCrashPreparation(
  host: ToposHost,
  reasonCode: PendingCrash['reasonCode'],
) {
  if (!(await readLogPolicy(host)).effective.prepareAfterCrash) {
    return { recorded: false };
  }
  if (!['host-exited-abnormally', 'startup-failed'].includes(reasonCode)) {
    throw new HostError('INVALID_PARAMS', '异常类型无法识别。');
  }
  await updateLocalDocument<PendingCrash | null>(
    host,
    PENDING_FILE,
    pendingOf,
    () => null,
    () => ({ schemaVersion: 1 as const, observedAt: Date.now(), reasonCode }),
  );
  return { recorded: true };
}
function pendingOf(raw: unknown): PendingCrash | null {
  if (raw === null) {
    return null;
  }
  const item = objectOf(raw);
  onlyKeys(item, ['schemaVersion', 'observedAt', 'reasonCode']);
  if (
    item.schemaVersion !== 1 ||
    !Number.isFinite(item.observedAt) ||
    !['host-exited-abnormally', 'startup-failed'].includes(item.reasonCode as string)
  ) {
    throw new Error('异常标记无效');
  }
  return {
    schemaVersion: 1,
    observedAt: item.observedAt as number,
    reasonCode: item.reasonCode as PendingCrash['reasonCode'],
  };
}
export function readCrashPreparation(host: ToposHost) {
  return readLocalDocument(host, PENDING_FILE, pendingOf, () => null);
}
export function clearCrashPreparation(host: ToposHost) {
  return updateLocalDocument(
    host,
    PENDING_FILE,
    pendingOf,
    () => null,
    () => null,
  );
}

export async function diagnosticLogLocations(host: ToposHost) {
  const journal = await readLocalDocument<Activities>(host, EVENTS_FILE, activitiesOf, () => ({
    schemaVersion: 1,
    entries: [],
  }));
  const daemon = daemonLogPath(host.process.home);
  const available = await stat(daemon).then(
    (info) => info.isFile(),
    () => false,
  );
  const native = (await accesses.get(host)?.locations()) ?? [];
  return {
    locations: [
      {
        key: 'local-diagnostics',
        path: path.join(host.process.layout.user(host.userId).dir, EVENTS_FILE),
        available: journal.entries.length > 0,
        rotation: 'latest-100-entries',
      },
      {
        key: 'daemon',
        path: daemon,
        available,
        rotation: 'size-two-segments',
        maxSegmentBytes: HEALTH_LOG_MAX_BYTES,
        permitsOversizedLine: true,
      },
      ...native,
    ],
    unavailable: native.some((entry) => entry.key === 'host-console') ? [] : ['host-console'],
  };
}

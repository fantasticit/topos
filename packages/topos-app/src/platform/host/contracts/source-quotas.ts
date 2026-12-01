/**
 * 宿主 `session.engines.quota` 答复的控制面解析：单条快照沿用插件契约的闭合解析（未知有效性按
 * 暂不可用），再要求宿主盖的拥有者与引擎标识齐全；不是预期形状（旧宿主、出错）即 `undefined`，
 * 界面按「没有额度信息」处理，不加提示。
 */
import { sourceQuotaSnapshotOf } from '@topos/plugin-contract';
import type { SourceQuotaSnapshot } from '@topos/ui/platform/host/contracts/source-quota.js';

export interface SourceQuotaReading {
  readonly quotas: readonly SourceQuotaSnapshot[];
  /** 这一次读取失败的引擎；它们的旧快照据此转为尚未更新。 */
  readonly failures: readonly { readonly owner: string; readonly engineId: string }[];
}

type JsonRecord = Readonly<Record<string, unknown>>;

const record = (value: unknown): JsonRecord | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;

const token = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' && value.length <= 256 ? value : undefined;

function ownedOf(value: unknown) {
  const row = record(value);
  const owner = token(row?.owner);
  const engineId = token(row?.engineId);
  return owner === undefined || engineId === undefined ? undefined : { owner, engineId };
}

export function sourceQuotaReadingOf(value: unknown): SourceQuotaReading | undefined {
  const reply = record(value);
  if (reply === undefined || !Array.isArray(reply.quotas)) {
    return undefined;
  }
  const quotas = reply.quotas.flatMap((item): SourceQuotaSnapshot[] => {
    const owned = ownedOf(item);
    const snapshot = sourceQuotaSnapshotOf(item);
    return owned === undefined || snapshot === undefined
      ? []
      : [
          {
            ...owned,
            sourceId: snapshot.sourceId,
            state: snapshot.state,
            ...(snapshot.remainingPercent === undefined
              ? {}
              : { remainingPercent: snapshot.remainingPercent }),
            ...(snapshot.resetsAt === undefined ? {} : { resetsAt: snapshot.resetsAt }),
            ...(snapshot.capturedAt === undefined ? {} : { capturedAt: snapshot.capturedAt }),
          },
        ];
  });
  const failures = (Array.isArray(reply.failures) ? reply.failures : []).flatMap((item) => {
    const owned = ownedOf(item);
    return owned === undefined ? [] : [owned];
  });
  return { quotas, failures };
}

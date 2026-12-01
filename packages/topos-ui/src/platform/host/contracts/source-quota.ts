/**
 * 一条来源额度快照的界面形状（宿主 `session.engines.quota` 的一条）。
 *
 * `owner` / `engineId` 由宿主按贡献方盖章；`sourceId` 与引擎行的 `sourceId` 同一键空间。
 * 剩余只在有效时有；其余状态一律不得显示成数字。
 */
export type SourceQuotaState = 'available' | 'unavailable' | 'stale' | 'not-subscription';

export interface SourceQuotaSnapshot {
  readonly owner: string;
  readonly engineId: string;
  readonly sourceId: string;
  readonly state: SourceQuotaState;
  readonly remainingPercent?: number | undefined;
  readonly resetsAt?: number | undefined;
  readonly capturedAt?: number | undefined;
}

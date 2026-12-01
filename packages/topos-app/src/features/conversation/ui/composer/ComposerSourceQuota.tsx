/**
 * Q02 的输入坞接线：当前所选引擎行所属来源的额度摘要，挂在输入框底部一行。
 *
 * 只在选了引擎行、且该来源有快照（或该引擎读取失败）时出现；主模型或模型组没有订阅额度，
 * 缺省什么都不摆。选中的来源变化时问一次宿主（「摘要出现」那一次拉取）。
 */
import { useEffect } from 'react';
import { selectedEngineRow } from '@topos/ui/features/models/ui/ComposerEngineRows.js';
import { SourceQuotaSummary } from '@topos/ui/features/models/ui/SourceQuotaSummary.js';
import {
  useSessionEngineModels,
  useSourceQuotaScope,
  useTaskModelScope,
} from '@/features/models/application/index.js';

export function ComposerSourceQuota() {
  const scope = useTaskModelScope();
  const quota = useSourceQuotaScope();
  const engines = useSessionEngineModels(scope?.bridge, scope?.workspaceId ?? '');
  const row = selectedEngineRow(engines.models, scope?.selection);
  const reload = quota?.reload;
  const source = row === undefined ? '' : JSON.stringify([row.owner, row.engineId, row.sourceId]);
  useEffect(() => {
    if (source !== '') {
      reload?.();
    }
  }, [source, reload]);
  if (quota === null || row === undefined) {
    return null;
  }
  const now = Date.now();
  const current = quota.quotaFor(row, now);
  return current === undefined ? null : (
    <SourceQuotaSummary
      sourceTitle={row.sourceTitle}
      quota={current}
      now={now}
      hidden={quota.menuOpen}
    />
  );
}

import { thinkingLabel, thinkingOptions } from '@topos/core/thinking';
import { ProviderSourceLogo } from './ProviderSourceLogo.js';
import { ProviderLogo } from './ProviderLogo.js';
import { useSessionEngineModels } from '../application/use-session-engine-models.js';
import { useCallback } from 'react';
import {
  ComposerModel as ModelPicker,
  type ComposerModelProps,
} from '@topos/ui/features/models/ui/ComposerModel.js';
import { SourceQuotaMeter } from '@topos/ui/features/models/ui/SourceQuotaMeter.js';
import { useTaskModelScope } from '../application/task-model-choice.js';
import { useSourceQuotaScope } from '../application/source-quota-scope.js';
import { useModelSettings } from '../application/use-model-settings.js';
import { useModelPins } from '../application/use-model-pins.js';
import { MAIN_MODEL_REQUIREMENTS, isListedModelCompatible } from '../model/model-compatibility.js';

export function ComposerModel(props: ComposerModelProps & { thinkingValue?: string | undefined }) {
  const scope = useTaskModelScope();
  const bridge = scope?.bridge;
  const run = useCallback(
    async (method: string, params: Record<string, unknown>) => {
      if (bridge === undefined) {
        throw new Error('后台服务未连接。');
      }
      return bridge.call(method, params);
    },
    [bridge],
  );
  const state = useModelSettings(run, bridge !== undefined);
  const pinned = useModelPins(bridge === undefined ? undefined : run);
  const engines = useSessionEngineModels(bridge, scope?.workspaceId ?? '');
  // 只在输入坞里有：组头额度（Q01），菜单打开时拉一次。
  const quota = useSourceQuotaScope();
  const selection = scope?.selection ?? props.selection;
  const groups = state.settings?.groups.map((group) => ({
    id: group.id,
    name: group.name,
    available: group.members.some(
      (member) =>
        member.enabled &&
        props.models.some(
          (model) =>
            member.profileId === model.id &&
            isListedModelCompatible(model, MAIN_MODEL_REQUIREMENTS),
        ),
    ),
  }));
  const selectedModel = props.models.find((item) => item.id === props.currentModelId);
  const option = thinkingOptions(selectedModel?.thinking).find(
    (item) =>
      item.value ===
      (props.thinkingValue ??
        (selectedModel?.thinking?.kind === 'fixed'
          ? undefined
          : selectedModel?.thinking?.defaultValue)),
  );
  // 组与引擎行都不读主模型的思考档位。
  const summary =
    selection?.kind === 'group' || selection?.kind === 'engine' || option === undefined
      ? undefined
      : thinkingLabel(option).replace('思考', '');
  return (
    <ModelPicker
      {...props}
      configurationSummary={summary}
      renderSourceIcon={(channelId) => <ProviderSourceLogo sourceKey={channelId} size={16} />}
      renderEngineSourceIcon={(row) => (
        <ProviderLogo id={row.sourceKind ?? 'unknown'} name={row.sourceTitle} size={16} />
      )}
      renderEngineSourceQuota={
        quota === null
          ? undefined
          : (row) => {
              const now = Date.now();
              return <SourceQuotaMeter quota={quota.quotaFor(row, now)} now={now} />;
            }
      }
      engineModels={props.engineModels ?? engines.models}
      hiddenProfileIds={state.settings?.hiddenProfileIds ?? props.hiddenProfileIds}
      sourceOrder={state.settings?.sourceOrder ?? props.sourceOrder}
      groups={scope === null ? props.groups : groups}
      selection={selection}
      pins={pinned.pins}
      onSelect={(profileId) => {
        pinned.noteUsed(profileId);
        props.onSelect(profileId);
      }}
      loading={bridge === undefined ? props.loading : state.loading}
      error={bridge === undefined ? props.error : state.error}
      onOpen={
        bridge === undefined
          ? props.onOpen
          : () => {
              void state.reload();
              pinned.reload();
              engines.reload();
              quota?.reload();
              props.onOpen?.();
            }
      }
      // 调用方显式给的选择回调优先（输入区据它把「另开会话」拦在写入之前）。
      onChange={props.onChange ?? scope?.onChange}
    />
  );
}

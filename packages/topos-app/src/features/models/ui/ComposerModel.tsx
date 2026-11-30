import { thinkingLabel, thinkingOptions } from '@topos/core/thinking';
import { ProviderSourceLogo } from './ProviderSourceLogo.js';
import { useCallback } from 'react';
import {
  ComposerModel as ModelPicker,
  type ComposerModelProps,
} from '@topos/ui/features/models/ui/ComposerModel.js';
import { useTaskModelScope } from '../application/task-model-choice.js';
import { useModelSettings } from '../application/use-model-settings.js';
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
  const summary =
    (scope?.selection ?? props.selection)?.kind === 'group' || option === undefined
      ? undefined
      : thinkingLabel(option).replace('思考', '');
  return (
    <ModelPicker
      {...props}
      configurationSummary={summary}
      renderSourceIcon={(channelId) => <ProviderSourceLogo sourceKey={channelId} size={16} />}
      hiddenProfileIds={state.settings?.hiddenProfileIds ?? props.hiddenProfileIds}
      sourceOrder={state.settings?.sourceOrder ?? props.sourceOrder}
      groups={scope === null ? props.groups : groups}
      selection={scope?.selection ?? props.selection}
      loading={bridge === undefined ? props.loading : state.loading}
      error={bridge === undefined ? props.error : state.error}
      onOpen={
        bridge === undefined
          ? props.onOpen
          : () => {
              void state.reload();
              props.onOpen?.();
            }
      }
      onChange={scope?.onChange ?? props.onChange}
    />
  );
}

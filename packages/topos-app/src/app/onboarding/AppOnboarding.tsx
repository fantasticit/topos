import { runModelAction } from '@/app/composition/app-flows.js';
import { createWorkspace, rememberName } from '@/app/composition/host-commands.js';
import { type LiveAction } from '@/app/composition/live-state.js';
import { Onboarding } from '@/app/onboarding/Onboarding.js';
import { missingSteps } from '@/app/onboarding/onboarding-steps.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { reportTo } from '@/shared/lib/report-error.js';
import type { ModelPurposeOption } from '@/features/models/model/model-purpose-options.js';
interface AppOnboardingProps {
  readonly externalEntry?: boolean;
  readonly onExternalAgent?: (() => void) | undefined;
  readonly bridge: HostBridge | undefined;
  readonly connected: boolean;
  readonly bootstrapped: boolean;
  readonly userName: string;
  readonly nameSkipped: boolean;
  readonly workspaces: readonly ListedWorkspace[];
  readonly models: readonly ListedModel[];
  readonly currentModelId: string | null;
  readonly modelChannels: readonly import('@/platform/host/contracts/model-listings.js').ListedModelChannel[];
  readonly modelPurposeOptions: readonly ModelPurposeOption[];
  readonly dispatchLive: (action: LiveAction) => void;
}
export function AppOnboarding(props: AppOnboardingProps) {
  const {
    bridge,
    connected,
    bootstrapped,
    userName,
    nameSkipped,
    workspaces,
    models,
    currentModelId,
    modelChannels,
    modelPurposeOptions,
    dispatchLive,
  } = props;
  const onboarding =
    connected && bootstrapped && bridge !== undefined
      ? missingSteps({
          displayName: userName,
          nameSkipped: nameSkipped,
          workspaces,
          models,
          currentModelId,
        })
      : [];
  return onboarding.length === 0 || (onboarding[0] === 'model' && props.externalEntry) ? null : (
    <Onboarding
      onExternalAgent={props.onExternalAgent}
      displayName={userName}
      nameSkipped={nameSkipped}
      workspaces={workspaces}
      models={models}
      currentModelId={currentModelId}
      modelChannels={modelChannels}
      modelPurposeOptions={modelPurposeOptions}
      onSaveName={(displayName) => {
        if (bridge !== undefined) {
          void rememberName(bridge, displayName, dispatchLive).catch(reportTo(dispatchLive));
        }
      }}
      onSkipName={() => {
        if (bridge !== undefined) {
          // 空串就是那句「不用称呼我」：宿主把它连同标记一起记下（`user-prompt.ts`）。
          void rememberName(bridge, '', dispatchLive).catch(reportTo(dispatchLive));
        }
      }}
      /*
       * **引导页上失败尤其不能吞。**
       *
       * 这一步是不能跳过的一堵墙（`skippableOf`）。重名、目录不可写、盘满都是真会
       * 发生的；吞掉之后用户看到的是"点了没反应"，而他没有第二条路可走。同一个
       * `createWorkspace` 在下面的 `onCreateWorkspace` 上一直带着 `.catch`，这里漏了。
       */
      onCreateWorkspace={(workspaceId, root) => {
        if (bridge !== undefined) {
          void createWorkspace(bridge, workspaceId, dispatchLive, root).catch(
            reportTo(dispatchLive),
          );
        }
      }}
      onModelAction={(method, params) => {
        if (bridge !== undefined) {
          return runModelAction(bridge, method, params, dispatchLive);
        }
        return Promise.reject(new Error('后台服务未连接，无法修改模型配置。'));
      }}
    />
  );
}

import { runModelAction } from '@/app/composition/app-flows.js';
import { createWorkspace, rememberName } from '@/app/composition/host-commands.js';
import { type LiveAction } from '@/app/composition/live-state.js';
import { Onboarding } from '@/app/onboarding/Onboarding.js';
import { missingSteps } from '@/app/onboarding/onboarding-steps.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { reportTo } from '@/shared/lib/report-error.js';
import type { ModelPurposeOption } from '@/features/models/model/index.js';
import {
  pluginSettingsPanesOf,
  type PluginCatalogRow,
} from '@/features/capabilities/data/index.js';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Welcome, OnboardingReady } from './Welcome.js';
import { useOnboardingFocus } from './use-onboarding-focus.js';
import { useTaskRuntime } from '@/features/conversation/index.js';
interface AppOnboardingProps {
  readonly onOpenChange?: (open: boolean) => void;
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
  readonly lastError: string;
  readonly dispatchLive: (action: LiveAction) => void;
  readonly pluginCatalog?: readonly PluginCatalogRow[] | undefined;
  /** 打开设置壳的「模型供应商」并滚到 `section` 那一格。 */
  readonly onOpenModelSettings?: ((section: string) => void) | undefined;
}

/** 「模型」组里第一个插件设置格的键；没有即 `undefined`。 */
function firstPluginModelPane(catalog: readonly PluginCatalogRow[] | undefined) {
  return pluginSettingsPanesOf(catalog ?? []).find((pane) => pane.group === 'model')?.key;
}
export function AppOnboarding(props: AppOnboardingProps) {
  const [started, setStarted] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const runtime = useTaskRuntime();
  const {
    onOpenChange,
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
    lastError,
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
  // 初次就绪或完成后不再因配置缺项重新进入；具体操作在其入口提示。
  useEffect(() => {
    if (connected && bootstrapped && bridge !== undefined && onboarding.length === 0 && !started) {
      setDismissed(true);
    }
  }, [connected, bootstrapped, bridge, onboarding.length, started]);
  const open = !dismissed && connected && bootstrapped && (started || onboarding.length > 0);
  useOnboardingFocus(open);
  useLayoutEffect(() => {
    onOpenChange?.(open);
    return () => onOpenChange?.(false);
  }, [open, onOpenChange]);
  if (dismissed || !connected || !bootstrapped) {
    return null;
  }
  if (onboarding.length === 0) {
    return started ? (
      <OnboardingReady
        workspace={
          workspaces.find((one) => one.id === runtime.workspaceId)?.name ??
          workspaces[0]?.name ??
          '已选择工作区'
        }
        model={models.find((one) => one.id === currentModelId)?.displayName ?? '尚未配置'}
        onFinish={() => setDismissed(true)}
      />
    ) : null;
  }
  if (!started && workspaces.length === 0) {
    return <Welcome onStart={() => setStarted(true)} onExit={() => setDismissed(true)} />;
  }
  const pluginModelPane = firstPluginModelPane(props.pluginCatalog);
  const openModelSettings = props.onOpenModelSettings;
  return (
    <Onboarding
      onExit={() => setDismissed(true)}
      onOpenPluginModelSources={
        pluginModelPane === undefined || openModelSettings === undefined
          ? undefined
          : () => {
              setDismissed(true);
              openModelSettings(pluginModelPane);
            }
      }
      displayName={userName}
      nameSkipped={nameSkipped}
      workspaces={workspaces}
      models={models}
      currentModelId={currentModelId}
      modelChannels={modelChannels}
      modelPurposeOptions={modelPurposeOptions}
      lastError={lastError}
      onDismissError={() => dispatchLive({ type: 'error', message: '' })}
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

import { useMemo } from 'react';
import { PLUGIN_SURFACES } from '../routing/plugin-surfaces.js';
import type { HostBridge } from '@topos/ui/rpc.js';
import { AssistantWorkbar } from './AssistantWorkbar.js';
import type { ExternalAgentPort } from '@/features/external-agent/index.js';
import { connectorHandlers, libraryHandlers } from '@/app/composition/app-flows.js';
import type { AppState } from '@/app/composition/app-state.js';
import { type AppAction } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import {
  type KernelPluginListing,
  type PluginCommandListing,
} from '@/features/capabilities/model/index.js';
import { type ConnectorPort } from '@/features/connectors/model/index.js';
import { LazyConnectorsPane } from '@/app/composition/lazy-routes.js';
import { LazyLibraryPane } from '@/features/library/index.js';
import { type McpPort } from '@/features/mcp/model/index.js';
import type { DormantSkillsPort, SummonPort } from '@/features/skill-catalog/application/index.js';
import { type LaunchpadAsset } from '@/features/skill-catalog/model/index.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { SummonRef } from '@topos/core/protocol';

import { folderPickerOf } from '@/platform/desktop/pick-folder.js';
import { useFolderPicker } from '@/shared/ui/FolderPickerProvider.js';
import type { WorkspaceFilesPort } from '@/features/workspaces/application/index.js';
import { surfaceReferenceFilesOf } from '@/app/composition/surface-reference-files.js';
interface WorkspaceRoutesProps {
  bridge?: HostBridge | undefined;
  onCompose: (text: string) => void;
  onAddFilesToTask?:
    ((rows: readonly LibraryRow[], signal: AbortSignal) => Promise<void>) | undefined;
  externalAgents?: ExternalAgentPort | undefined;
  library: readonly LibraryRow[];
  /** 宿主按上限没有回的件数。「我的文件」页顶那句降级交代靠它。 */
  libraryOmitted: number;
  /**
   * 取一件产物的内容。**第二格是出处，必填**：「我的文件」那一页是跨工作区的，
   * 这一格少一环，宿主就拿当前工作区去查别处的 id。
   */
  onRetrieve: (
    id: string,
    workspaceId: string | undefined,
  ) => Promise<{ mediaType: string; bytes: string } | undefined>;
  actions?: HostActions | undefined;
  workspaces: readonly ListedWorkspace[];
  onSelectWorkspace: (workspaceId: string) => void;
  /**
   * 「允许锁屏运行」此刻开着吗，以及怎么改它——原样交给插件页面
   * （定时任务那一屏顶上也有这一格，与设置里那一行是同一个偏好）。
   */
  keepAwake?: boolean | undefined;
  onSaveKeepAwake?: ((enabled: boolean) => Promise<void>) | undefined;
  onUseSkill?: ((skill: string) => void) | undefined;
  skills: readonly ListedAsset[];
  experts: readonly ListedAsset[];
  capabilities: readonly CapabilityRow[];
  models: readonly ListedModel[];
  kernelPlugins: KernelPluginListing;
  pluginCommands: PluginCommandListing;
  mcp?: McpPort | undefined;
  connectors?: ConnectorPort | undefined;
  dispatch: (action: AppAction) => void;
  teams: readonly string[];
  summon?: SummonPort | undefined;
  dormantSkills?: DormantSkillsPort | undefined;
  onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
  onSubmitCollaboration?: ((ref: SummonRef, prompt: string) => void) | undefined;
  assets: readonly LaunchpadAsset[];
  workspaceFiles?: WorkspaceFilesPort | undefined;
  state: AppState;
}
export function WorkspaceRoutes(props: WorkspaceRoutesProps) {
  const { state, dispatch } = props;
  /*
   * **挑目录这件事由装配点交下来**（`AppWorkspace` 的 `folderPicker`：原生优先、
   * 浏览器里退回问宿主要目录的那条降级路）。
   *
   * `?? folderPickerOf(window, undefined)` 那一半是给**单独渲染这棵子树的场合**留的：没有
   * provider 时仍然认桌面壳里的原生选择器，行为与从前逐字相同。**两处都给不出时是
   * `undefined`**，界面据"给没给"决定摆不摆那个按钮——交一个必然失败的实现，
   * 等于让它摆一个填出错路径的按钮。
   */
  const provided = useFolderPicker();
  const pickFolder = provided ?? folderPickerOf(window, undefined);
  const shared = useSurfaceShared(props);
  const pluginPage = state.route === 'connectors' || state.route === 'external-agents';
  return (
    <>
      {state.route === 'assistants' && (
        <AssistantWorkbar
          port={props.connectors}
          state={state}
          dispatch={dispatch}
          models={props.models}
          onWorkspace={props.onSelectWorkspace}
        />
      )}
      {state.route === 'library' ? (
        <LazyLibraryPane
          items={props.library}
          omitted={props.libraryOmitted}
          workspaces={props.workspaces}
          sessions={state.sessions}
          onAddToTask={props.onAddFilesToTask}
          onRetrieve={props.onRetrieve}
          {...libraryHandlers(props.actions)}
        />
      ) : null}
      {pluginPage || state.route === 'expert-skills' || state.route === 'workflows' ? (
        <LazyConnectorsPane
          externalAgents={props.externalAgents}
          key={pluginPage ? state.route : 'experts'}
          page={pluginPage ? 'plugins' : 'experts'}
          {...(state.route === 'external-agents' ? { defaultTab: 'external-agents' as const } : {})}
          skills={props.skills}
          experts={props.experts}
          capabilities={props.capabilities}
          /*
           * **模型档案摆到这一页上来**：能力卡片上那个「这一块用哪个
           * 模型」的下拉要它。那条指派从前在「设置 → 模型」的档案卡上，
           * 于是用户要在两个页面之间来回找同一件事。
           */
          models={props.models}
          kernelPlugins={props.kernelPlugins}
          /*
           * **没生效的那些命令摆在插件页上。** 用户装了插件、命令
           * 没出现，他会来这一页找答案——把答案放在他不会去的地方
           * 等于没放。
           */
          commandRejections={props.pluginCommands.rejected}
          {...(props.mcp === undefined ? {} : { mcp: props.mcp })}
          connectors={props.connectors}
          onConnectorDraft={(text, workspaceId) => {
            props.onSelectWorkspace(workspaceId);
            dispatch({ type: 'workspace', workspaceId });
            props.dispatch({ type: 'compose-prompt', text });
            dispatch({ type: 'route', route: 'launchpad' });
          }}
          teams={props.teams}
          {...(props.summon === undefined ? {} : { summon: props.summon })}
          {...(props.dormantSkills === undefined ? {} : { dormantSkills: props.dormantSkills })}
          {...(props.onSummonTask === undefined ? {} : { onSummonTask: props.onSummonTask })}
          /*
           * 「开发插件」。**交给已有的技能选择那条路**：动作只是把
           * 那份技能选进输入框，剩下的由 AI 照着技能正文做——包括
           * 最后那一步安装，它仍然要走加载前的授信确认，不绕。
           */
          onDevelopPlugin={(skill) => {
            props.dispatch({ type: 'compose-skill', skill });
          }}
          onUseSkill={props.onUseSkill}
          {...connectorHandlers(props.actions)}
        />
      ) : null}
      {PLUGIN_SURFACES.map(({ id, Component }) => (
        <Component
          key={id}
          active={state.route === id}
          context={{
            bridge: props.bridge,
            workspaceId: state.workspaceId,
            workspaces: props.workspaces,
            models: props.models,
            assets: props.assets,
            summons: shared.summons,
            connectors: props.connectors,
            capabilities: props.capabilities,
            sessions: shared.sessions,
            ...(state.currentSessionId === null
              ? {}
              : { currentSessionId: state.currentSessionId }),
            composerSendShortcut: state.composerSendShortcut,
            keepAwake: props.keepAwake ?? false,
            ...(props.onSaveKeepAwake === undefined
              ? {}
              : { onSaveKeepAwake: props.onSaveKeepAwake }),
            ...shared.referenceFiles,
            onWorkspace: (workspaceId) => {
              props.onSelectWorkspace(workspaceId);
              dispatch({ type: 'route', route: id });
            },
            onCompose: props.onCompose,
            /* 「配置自定义模型」要落在模型那一页上，不是设置的缺省页。 */
            onConfigureModel: () => dispatch({ type: 'open-settings', pane: 'model' }),
            onManagePlugins: () => dispatch({ type: 'route', route: 'connectors' }),
            onManageSkills: () => dispatch({ type: 'route', route: 'expert-skills' }),
            ...(pickFolder === undefined ? {} : { onPickFolder: pickFolder }),
            onOpenSession: (sessionId) => dispatch({ type: 'select-session', sessionId }),
            ...(props.onSummonTask === undefined ? {} : { onSummonTask: props.onSummonTask }),
            ...(props.onSubmitCollaboration === undefined
              ? {}
              : { onSubmitCollaboration: props.onSubmitCollaboration }),
          }}
        />
      ))}
    </>
  );
}

/**
 * 三个插件页共用的那几样，**算一次、按真正的依赖记住**。
 *
 * 它们从前写在 `PLUGIN_SURFACES.map` 的循环体里：根组件每收一帧，文件候选（每个文件跑
 * 一遍正则）、会话清单、专家与团队列表就各算三遍，而三页里通常只有一页在前台、
 * 另外两页第一行就 `return null`。
 */
function useSurfaceShared(props: WorkspaceRoutesProps) {
  const { state, summon } = props;
  const summons = useMemo(
    () => [...(summon?.experts ?? []), ...(summon?.teams ?? [])],
    [summon?.experts, summon?.teams],
  );
  const summoned = summon?.summoned;
  const sessions = useMemo(
    () =>
      state.sessions.map((session) =>
        session.sessionId === state.currentSessionId && summoned != null
          ? { ...session, summon: summoned }
          : session,
      ),
    [state.sessions, state.currentSessionId, summoned],
  );
  const referenceFiles = useMemo(
    () =>
      surfaceReferenceFilesOf({
        workspaceFiles: props.workspaceFiles,
        library: props.library,
        sessionId: state.currentSessionId,
      }),
    [props.workspaceFiles, props.library, state.currentSessionId],
  );
  return { summons, sessions, referenceFiles };
}

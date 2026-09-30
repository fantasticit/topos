import { useMemo } from 'react';
import { PLUGIN_SURFACES } from '../routing/plugin-surfaces.js';
import { PluginSurfaceHost } from '../routing/PluginSurfaceHost.js';
import { AGENT_COLLABORATION_SURFACE } from '@topos/plugin-team/browser';
import type { HostBridge } from '@topos/ui/rpc.js';
import { AssistantWorkbar } from './AssistantWorkbar.js';
import {
  ExternalAgentCenter,
  useAgentRuntimes,
  type ExternalAgentPort,
} from '@/features/external-agent/index.js';
import { AgentCatalogSlot, TeamCatalogSlot } from '@/features/skill-catalog/index.js';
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
import {
  activeCatalogSurfaces,
  type PluginCatalogRow,
} from '@/features/capabilities/data/plugin-catalog.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { SummonRef } from '@topos/core/protocol';
import type { AgentCatalogSlotProps, TeamCatalogSlotProps } from '@topos/ui/surface.js';

import { folderPickerOf } from '@/platform/desktop/pick-folder.js';
import { useFolderPicker } from '@/shared/ui/FolderPickerProvider.js';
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
  pluginCatalog?: readonly PluginCatalogRow[] | undefined;
  models: readonly ListedModel[];
  kernelPlugins: KernelPluginListing;
  pluginCommands: PluginCommandListing;
  mcp?: McpPort | undefined;
  connectors?: ConnectorPort | undefined;
  dispatch: (action: AppAction) => void;
  summon?: SummonPort | undefined;
  dormantSkills?: DormantSkillsPort | undefined;
  onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
  onSubmitCollaboration?: ((ref: SummonRef, prompt: string) => void) | undefined;
  assets: readonly LaunchpadAsset[];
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
  const catalogRoutes = activeCatalogSurfaces(props.pluginCatalog ?? [], 'route');
  const currentWorkspace = props.workspaces.find((workspace) => workspace.id === state.workspaceId);
  const compatibilitySurfaceIds = new Set(PLUGIN_SURFACES.map((surface) => surface.id));
  /*
   * **「外部 Agent」那块配置面由这一层渲染、由「智能体」页摆位置。**
   *
   * 它认得 `external.*` 那套端口，而那套端口住在宿主这一侧；「智能体」整屏是
   * `@topos/plugin-team` 的，插件不许反向引用宿主。于是走 `SurfaceContext` 上那个
   * 位置（`externalAgentsSlot`，样板取自 `preview.seam`）：**没有端口就不给这一格**，
   * 页面据此降级成只剩「接入远程 Agent」，不是摆一句「暂无」。
   *
   * 记住它：这棵子树挂在根组件下，模型流式输出时每一帧都会重渲，而这一块与那些帧无关。
   */
  /*
   * **Agent 那一档的整片目录也由这一层渲染。**
   *
   * 「Agent 与技能」那一页撤了之后，这份目录的去处是「智能体 → Agent」
   * （`topos-agent-ia` 第 4 步）：它读的是 `summon.list`，而那套端口在宿主这一侧。
   *
   * **它现在是渲染函数**（`topos-agent-modal-builders` D2）：自建 Agent 那张表撤了，
   * 改、删、以及「这一位是运行时的影子，不列」三件只有那一屏知道的事要递回去
   * （整段理由在 `AgentCatalogSlot` 与 `@topos/ui` 的同名类型上）。
   *
   * **装不到 `summon` 端口时整格不给**，那一档因此没有目录——命令行宿主本来就没有
   * 这套端口。这里**不按「一位都没有」再收一道**：收了的话，用户建出第一位 Agent 时
   * 那一档还停在空白上，此后才长出网格，同一个位置前后两种样子。
   */
  const agentCatalogSlot = useMemo(() => {
    const summon = props.summon;
    if (summon === undefined) {
      return undefined;
    }
    const onSummon = props.onSummonTask;
    const onRemove = props.actions?.removeSummon;
    // 函数声明会被提升，TS 不肯把上面那次收窄带进去；先把要用的几样取出来。
    const experts = summon.experts;
    const onRefresh = summon.onOpen;
    /* 与小队那一格同形：这是一个**渲染函数**，不是一个组件。 */
    function renderAgentCatalog(slot: AgentCatalogSlotProps) {
      return (
        <AgentCatalogSlot
          cards={experts}
          revision={slot.revision}
          {...(onRefresh === undefined ? {} : { onRefresh })}
          {...(slot.omits === undefined ? {} : { omits: slot.omits })}
          {...(slot.editActionOf === undefined ? {} : { editActionOf: slot.editActionOf })}
          {...(slot.removeActionOf === undefined ? {} : { removeActionOf: slot.removeActionOf })}
          {...(onSummon === undefined ? {} : { onSummon })}
          {...(onRemove === undefined ? {} : { onRemove })}
        />
      );
    }
    return renderAgentCatalog;
  }, [props.summon, props.onSummonTask, props.actions]);
  /*
   * **小队那一档的目录也由这一层渲染**（`topos-agent-squad-ux` UX-01）。
   *
   * 与上面那一格的区别只有一处：**这一格是渲染函数**。编辑动作住在那一屏里
   * （读回原配置 → 组建表单），「目录该刷新了」也只有那一屏知道，而 `ReactNode`
   * 是一次求值的结果，递不回这两样（整段理由在 `@topos/ui` 的 `TeamCatalogSlot`）。
   *
   * **装不到 `summon` 端口时整格不给**，那一屏退回一行一条的列表——不是一片空白。
   * 这里**不按「一支都没有」再收一道**：收了的话，用户建出第一支小队时那一屏还停在
   * 列表形态，此后才换成卡片，同一个位置前后两种样子。
   */
  const teamCatalogSlot = useMemo(() => {
    const summon = props.summon;
    if (summon === undefined) {
      return undefined;
    }
    const onSummon = props.onSummonTask;
    const onRemove = props.actions?.removeSummon;
    // 函数声明会被提升，TS 不肯把上面那次收窄带进去；先把要用的两样取出来。
    const teams = summon.teams;
    const onRefresh = summon.onOpen;
    /*
     * 这是一个**渲染函数**，不是一个组件：它由那一屏在自己的渲染里调用一次，
     * 拿回一段界面。写成具名函数好让 lint 不把它误当成组件。
     */
    function renderTeamCatalog(slot: TeamCatalogSlotProps) {
      return (
        <TeamCatalogSlot
          cards={teams}
          revision={slot.revision}
          {...(onRefresh === undefined ? {} : { onRefresh })}
          {...(slot.editActionOf === undefined ? {} : { editActionOf: slot.editActionOf })}
          {...(onSummon === undefined ? {} : { onSummon })}
          {...(onRemove === undefined ? {} : { onRemove })}
        />
      );
    }
    return renderTeamCatalog;
  }, [props.summon, props.onSummonTask, props.actions]);
  /*
   * **「哪些运行时可用」也由这一层读，然后交给那一屏**（`topos-agent-runtime` D3）。
   *
   * 唯一真相是「Agent 运行时」那一档的配置（`external-agent.list`），而那套端口住在
   * 宿主这一侧；那一屏是 `@topos/plugin-team` 的，插件不许引 `plugin-external-agent`
   * （CLAUDE.md 只认三条横向依赖，`team → external-agent` 不在其中）。
   * **两个插件的组合就发生在这一行**，不发生在插件之间。
   */
  const externalEnabled = props.capabilities.some(
    (item) => item.id === 'external-agent' && item.enabled,
  );
  const externalPort = externalEnabled ? props.externalAgents : undefined;
  const agentRuntimes = useAgentRuntimes(externalPort);
  const externalAgentsSlot = useMemo(
    () => (externalPort === undefined ? undefined : <ExternalAgentCenter port={externalPort} />),
    [externalPort],
  );
  /*
   * **「插件」页现在只有一个真路由，另外两个是旧的。**
   *
   * 「Agent 与技能」那一页撤了（`topos-agent-ia` 第 4 步），它下面三块各自搬了家。
   * `expert-skills` 与 `workflows` 这两个路由仍可能从历史状态、命令面板记录或
   * 旧的深链进来——**它们落到「插件」页，不落进一片空白**。
   */
  const pluginPage =
    state.route === 'connectors' ||
    state.route === 'skills' ||
    state.route === 'expert-skills' ||
    state.route === 'workflows';
  /*
   * **从「管理技能」进来就停在技能那一档。**
   *
   * 「插件」页缺省停在「插件」档（用户从一级导航点进来要看的是能力与授权）；而
   * 输入框里那条「管理技能」、以及两个旧路由（它们从前指的是「Agent 与技能」页，
   * 缺省也是技能档）要的是另一档。**不这么分的话，那条「管理技能」点下去落在
   * 一页能力开关上**——用户读完仍然不知道技能在哪。
   */
  const skillsFirst = pluginPage && state.route !== 'connectors';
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
      {pluginPage ? (
        <LazyConnectorsPane
          key={state.route}
          page="plugins"
          {...(skillsFirst ? { defaultTab: 'skills' as const } : {})}
          skills={props.skills}
          experts={props.experts}
          capabilities={props.capabilities}
          {...(props.pluginCatalog === undefined ? {} : { pluginCatalog: props.pluginCatalog })}
          {...(props.bridge === undefined ? {} : { bridge: props.bridge })}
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
          {...(props.summon === undefined ? {} : { summon: props.summon })}
          {...(props.dormantSkills === undefined ? {} : { dormantSkills: props.dormantSkills })}
          /*
           * 「开发插件」。**交给已有的技能选择那条路**：动作只是把
           * 那份技能选进输入框，剩下的由 AI 照着技能正文做——包括
           * 最后那一步安装，它仍然要走加载前的授信确认，不绕。
           */
          onDevelopPlugin={(skill) => {
            props.dispatch({ type: 'compose-skill', skill });
          }}
          onUseSkill={props.onUseSkill}
          /* 「查看 Agent」跳「智能体」页：那一档已经不在这一页上了。 */
          onOpenAgents={() => dispatch({ type: 'route', route: AGENT_COLLABORATION_SURFACE.id })}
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
            ...(externalAgentsSlot === undefined ? {} : { externalAgentsSlot }),
            ...(agentCatalogSlot === undefined ? {} : { agentCatalogSlot }),
            ...(teamCatalogSlot === undefined ? {} : { teamCatalogSlot }),
            ...(agentRuntimes === undefined ? {} : { agentRuntimes }),
            ...(state.currentSessionId === null
              ? {}
              : { currentSessionId: state.currentSessionId }),
            keepAwake: props.keepAwake ?? false,
            ...(props.onSaveKeepAwake === undefined
              ? {}
              : { onSaveKeepAwake: props.onSaveKeepAwake }),
            onWorkspace: (workspaceId) => {
              props.onSelectWorkspace(workspaceId);
              dispatch({ type: 'route', route: id });
            },
            onCompose: props.onCompose,
            /* 「配置自定义模型」要落在模型那一页上，不是设置的缺省页。 */
            onConfigureModel: () => dispatch({ type: 'open-settings', pane: 'model' }),
            onManageSkills: () => dispatch({ type: 'route', route: 'skills' }),
            ...(pickFolder === undefined ? {} : { onPickFolder: pickFolder }),
            onOpenSession: (sessionId) => dispatch({ type: 'select-session', sessionId }),
            ...(props.onSummonTask === undefined ? {} : { onSummonTask: props.onSummonTask }),
            ...(props.onSubmitCollaboration === undefined
              ? {}
              : { onSubmitCollaboration: props.onSubmitCollaboration }),
          }}
        />
      ))}
      {catalogRoutes
        .filter((surface) => !compatibilitySurfaceIds.has(surface.id))
        .map((surface) => (
          <PluginSurfaceHost
            key={`${surface.pluginId}:${surface.id}`}
            active={state.route === surface.id}
            assets={props.assets}
            bridge={props.bridge}
            connectors={props.connectors}
            keepAwake={props.keepAwake ?? false}
            models={props.models}
            navigation={{
              targets: {
                configureModel: 'platform-route:model-settings',
                manageSkills: 'platform-route:skills',
              },
              open(handle) {
                if (handle === 'platform-route:model-settings') {
                  dispatch({ type: 'open-settings', pane: 'model' });
                  return;
                }
                dispatch({ type: 'route', route: 'skills' });
              },
            }}
            onCompose={props.onCompose}
            onSaveKeepAwake={props.onSaveKeepAwake}
            onWorkspace={props.onSelectWorkspace}
            surface={surface}
            summons={shared.summons}
            workspaces={props.workspaces.map((workspace) => ({
              id: workspace.id,
              name: workspace.name,
            }))}
            {...(currentWorkspace === undefined
              ? {}
              : { workspace: { id: currentWorkspace.id, name: currentWorkspace.name } })}
          />
        ))}
    </>
  );
}

/**
 * 三个插件页共用的那几样，**算一次、按真正的依赖记住**。
 *
 * 它们从前写在 `PLUGIN_SURFACES.map` 的循环体里：根组件每收一帧，会话清单与
 * Agent、小队列表就各算三遍，而三页里通常只有一页在前台、另外两页第一行就
 * `return null`。
 *
 * **这里从前还算一份「文件候选」**（每个文件跑一遍正则），唯一的消费者是「项目群聊」
 * 那个输入区；那一屏撤了之后它一并撤掉（`topos-agent-ia` D4）。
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
  return { summons, sessions };
}

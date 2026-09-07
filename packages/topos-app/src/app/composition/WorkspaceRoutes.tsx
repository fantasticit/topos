import { WikiRoute } from '@/features/wiki/index.js';
import type { WikiService } from '@/features/wiki/model/index.js';
import { AssistantCenter } from '@/features/connectors/index.js';
import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { connectorHandlers, libraryHandlers } from '@/app/composition/app-flows.js';
import type { AppState } from '@/app/composition/app-state.js';
import { type AppAction } from '@/app/composition/app-state.js';
import type { HostActions } from '@/app/composition/host-actions.js';
import type { AutomationPort } from '@/features/automation/application/index.js';
import type { AutomationEditorContext } from '@/features/automation/index.js';
import { AutomationRoute } from '@/features/automation/index.js';
import {
  type KernelPluginListing,
  type PluginCommandListing,
} from '@/features/capabilities/model/index.js';
import { type ConnectorPort } from '@/features/connectors/model/index.js';
import { LibraryPane } from '@/features/library/index.js';
import { type McpPort } from '@/features/mcp/model/index.js';
import type { DormantSkillsPort, SummonPort } from '@/features/skill-catalog/application/index.js';
import { listedSkills, type LaunchpadAsset } from '@/features/skill-catalog/model/index.js';
import { WorkspacePane } from '@/features/workspaces/index.js';
import { type LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { SummonRef } from '@topos/core/protocol';
interface WorkspaceRoutesProps {
  wiki?: WikiService | undefined;
  onWikiCompose: (text: string) => void;
  library: readonly LibraryRow[];
  onRetrieve: (id: string) => Promise<{ mediaType: string; bytes: string } | undefined>;
  actions?: HostActions | undefined;
  workspaces: readonly ListedWorkspace[];
  onSelectWorkspace: (workspaceId: string) => void;
  onCreateWorkspace: (workspaceId: string, root?: string) => void;
  onNew: () => void;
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
  assets: readonly LaunchpadAsset[];
  state: AppState;
  readonly automation?: AutomationPort | undefined;
}
function automationEditorContextOf(props: WorkspaceRoutesProps): AutomationEditorContext {
  return {
    workspaces: props.workspaces,
    connectors: props.connectors,
    models: props.models,
    /*
     * **只递技能，专家过滤掉。**
     *
     * 递整份清单时编辑页上会并排出现两颗按钮做**两件不同的事**，而屏幕上没有任何东西
     * 说得出差别：点「技能」，清单里有一行明明白白标着「专家」（`SkillPicker` 自己就
     * 会渲染 `kind === 'expert'` 的行），选中它走 `promptWithSkill` 往提示词里追加一段
     * `@expert{...}` 文本，而旁边「专家」那一格**仍是空的**。用户以为召唤好了，任务跑
     * 起来时那位专家的正文与技能一份都没装——两样都在 `createAgent` 那一刻定死，
     * 一段文本改变不了它们（`AutomationEditor` 的 `AssetRow` 上写着这条裁决）。
     *
     * 过滤器取 `listedSkills`，与输入框那一侧**同一个**（`AppComposer` 在同一份
     * `props.assets` 上走的就是它）：另写一个判据就是第二种"什么算技能"的语义。
     */
    skills: listedSkills(props.assets ?? []),
    summons: [...(props.summon?.experts ?? []), ...(props.summon?.teams ?? [])],
    onConfigureModel: () => {
      props.dispatch({ type: 'open-settings' });
    },
    onManageSkills: () => {
      props.dispatch({ type: 'route', route: 'expert-skills' });
    },
  };
}
export function WorkspaceRoutes(props: WorkspaceRoutesProps) {
  const { state, dispatch } = props;
  return (
    <>
      {state.route === 'wiki' &&
      props.capabilities.some((item) => item.id === 'wiki' && item.enabled) ? (
        <WikiRoute
          service={props.wiki}
          workspaceId={state.workspaceId}
          workspaces={props.workspaces}
          onWorkspace={(workspaceId) => {
            props.onSelectWorkspace(workspaceId);
            dispatch({ type: 'route', route: 'wiki' });
          }}
          onCompose={props.onWikiCompose}
        />
      ) : null}
      {state.route === 'library' ? (
        <LibraryPane
          items={props.library}
          onRetrieve={props.onRetrieve}
          {...libraryHandlers(props.actions)}
        />
      ) : null}
      {state.route === 'workspaces' ? (
        <WorkspacePane
          workspaces={props.workspaces}
          sessions={state.sessions}
          currentId={state.workspaceId}
          onSelect={(workspaceId) => {
            props.onSelectWorkspace(workspaceId);
            dispatch({ type: 'workspace', workspaceId });
            dispatch({ type: 'route', route: 'workspaces' });
          }}
          onCreate={props.onCreateWorkspace}
          {...(props.actions === undefined
            ? {}
            : {
                onReveal: (workspaceId: string) => {
                  void props.actions?.revealWorkspace(workspaceId);
                },
              })}
          onStart={() => {
            props.onNew();
            dispatch({ type: 'route', route: 'launchpad' });
          }}
        />
      ) : null}
      {state.route === 'assistants' && props.connectors !== undefined ? (
        <AssistantCenter
          port={props.connectors}
          models={props.models.filter((one) => one.available !== false && one.purpose === 'chat')}
          onOpen={(assistant) => {
            props.onSelectWorkspace(assistant.workspaceId);
            dispatch({ type: 'workspace', workspaceId: assistant.workspaceId });
            dispatch({ type: 'sandbox', sandboxMode: assistant.sandboxMode });
            dispatch({ type: 'select-session', sessionId: assistant.sessionId });
          }}
        />
      ) : null}
      {state.route === 'connectors' ||
      state.route === 'expert-skills' ||
      state.route === 'workflows' ? (
        <ConnectorsPane
          key={state.route === 'connectors' ? 'plugins' : 'experts'}
          page={state.route === 'connectors' ? 'plugins' : 'experts'}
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
          {...connectorHandlers(props.actions)}
        />
      ) : null}
      <AutomationRoute
        route={state.route}
        automation={props.automation}
        editor={automationEditorContextOf(props)}
      />
    </>
  );
}

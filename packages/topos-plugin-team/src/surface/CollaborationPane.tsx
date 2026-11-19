import { Alert } from 'antd';
import { Button } from '@topos/ui/controls.js';
import { PaneTabs } from '@topos/ui/shared/ui/PaneTabs.js';
import { Cloud, Plus, Robot, UsersThree } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EXPERT_PACKAGE_SUMMON_PROVIDER, type SummonRef } from '@topos/core/protocol';

import { TEAM_SUMMON_PROVIDER } from '../browser.js';
import type { AvatarRef } from '@topos/ui/agent.js';
import type {
  AgentCatalogEntry,
  AgentCatalogSlot,
  AgentRuntimeOption,
  TeamCatalogEntry,
  TeamCatalogSlot,
} from '@topos/ui/surface.js';

import type { AgentProfile } from '../agent-profile.js';
import { AgentCatalogView, TeamCatalogView, type CatalogAgent } from './CatalogViews.js';
import { RemoteAgentDialog } from './AgentDialogs.js';
import { AgentEditorView } from './AgentEditor.js';
import { isRuntimeShadow } from './runtime-shadow.js';
import type { AvatarUpload, CollaborationService, TeamDraft } from './model.js';
import { TeamBuilder, type AgentChoice } from './TeamBuilder.js';
import styles from './collaboration-pane.module.css';

export interface CollaborationTeam {
  readonly id: string;
  readonly displayName?: string | undefined;
  readonly description?: string | undefined;
  readonly members: readonly string[];
  readonly avatar?: AvatarRef | undefined;
  readonly removable?: true | undefined;
  /**
   * 这一支从哪儿来。**它与 `removable` 是两个问题**：
   *
   *  - `package`——随 Agent 包一起装进来的。它的正文住在包里，**没有、也不该有一份
   *    `TEAM.md` 形态的原文**（`team-rpc.ts` 的 `readTeam` 注释），而宿主的 `team.save`
   *    只写 `<ws>/teams/`。给它摆编辑，点下去要么失败、要么在工作区里造出一个同名影子；
   *  - `team-md`——这个工作区自己写的那一份，编辑与删除都落得下去。
   *
   * 包那一支的 `removable` 说的是**卸载提供它的那个插件**，与"改改成员名单"完全不是
   * 一件事，措辞与后果也不一样。因此「能不能编辑」看的是这一格，不是 `removable`。
   *
   * **缺席当作 `team-md`**：这个字段是后加的，不给的调用方（用例与嵌入场景）
   * 行为与从前逐字相同。
   */
  readonly source?: 'package' | 'team-md' | undefined;
}

/**
 * 这一队能不能在这儿改。**判据只有一处，界面上三处读它**：那枚来源标记、
 * 那个「⋯」摆不摆，以及卡片网格那一档上那枚编辑摆不摆。
 *
 * 分成几处渲染、一处判定，是因为「不只靠颜色」这条要求的正是同一件事说两遍——
 * 一遍是文字，一遍是操作入口在不在场（`control/rules/ux-design-principles.md` §2）。
 *
 * **入参放宽成结构类型**：宿主那张卡（`TeamCatalogEntry`）与这一屏自己的
 * `CollaborationTeam` 都只需摆得出那两栏，判定仍只有这一处。
 */
export function teamEditable(team: {
  readonly removable?: true | undefined;
  readonly source?: 'package' | 'team-md' | undefined;
  /** 宿主目录那张卡给的是提供方（召唤目录的 `provider`）：本插件自己的条目才改得动。 */
  readonly provider?: string | undefined;
}): boolean {
  return (
    team.removable === true &&
    team.source !== 'package' &&
    (team.provider === undefined || team.provider === TEAM_SUMMON_PROVIDER)
  );
}

export interface CollaborationExpert {
  readonly id: string;
  readonly displayName?: string | undefined;
  readonly description?: string | undefined;
}

export interface CollaborationAgentIdentity {
  readonly id: string;
  readonly displayName: string;
}

/** 一行页签上的三档。**不分组**（`topos-agent-page-tabs` D1）。 */
type CollaborationTab = 'catalog' | 'teams' | 'external';

/**
 * 此刻开着哪一张创建表单。**它们是弹窗，不是第四、第五个页签**
 * （`topos-agent-modal-builders` D3）：身后那一屏与它的页签一直在，
 * 用户不会因为点了「添加 Agent」就失去「我在哪一档」这个坐标。
 */
type BuilderForm = 'agent' | 'team';

/**
 * **标题右边那一枚动作跟着当前页签换**（`topos-agent-page-tabs` D5）。
 *
 * 不摆一枚在当前页签上没有意义的按钮：「组建 Agent 小队」摆在「Agent 运行时」那一档上
 * 是一颗会把人带走的按钮，三枚一起摆则是让用户自己猜哪一枚属于眼前这一屏。
 */
const TAB_ACTIONS: Record<CollaborationTab, string> = {
  catalog: '添加 Agent',
  teams: '组建 Agent 小队',
  external: '接入远程',
};

const COORDINATOR: CollaborationExpert = {
  id: 'topos-coordinator',
  displayName: '主协调 Agent',
  description: '任务拆解、调度与汇总',
};

/**
 * 一个页签的标签：图标 + 名字 + 数量。
 *
 * **`data-tab` 是定位口**，用例按它找（可访问名里带着数量，按名字找等于把骨架
 * 用例绑死在"今天这一屏上有几个 Agent"上）。
 */
function TabLabel(props: {
  readonly tab: CollaborationTab;
  readonly icon: typeof Robot;
  readonly label: string;
  readonly count?: number | undefined;
}) {
  const Icon = props.icon;
  return (
    <span
      className={styles.tabLabel}
      data-tab={props.tab}
      {...(props.count === undefined ? {} : { 'data-count': props.count })}
    >
      <Icon size={15} />
      {props.label}
      {props.count === undefined ? null : <em>{props.count}</em>}
    </span>
  );
}

export function CollaborationPane(props: {
  readonly service: CollaborationService;
  readonly initial?: { readonly profiles: readonly AgentProfile[]; readonly error: string };
  readonly teamEnabled?: boolean | undefined;
  readonly externalEnabled?: boolean | undefined;
  readonly workspaceId: string;
  readonly workspaces?: readonly { readonly id: string; readonly name: string }[] | undefined;
  readonly onWorkspace?: ((id: string) => void) | undefined;
  readonly experts: readonly CollaborationExpert[];
  readonly agentIdentities?: readonly CollaborationAgentIdentity[] | undefined;
  readonly teams: readonly CollaborationTeam[];
  /**
   * **Agent 那一档的整片目录**，由宿主渲染（卡片网格 + 点开的详情弹窗）。
   *
   * **随应用提供的与本工作区自建的进同一片网格**（`topos-agent-modal-builders` D2）：
   * 这里从前是两节——上节宿主的成品包，下节这一屏自己画的一张表。用户挑人时关心的是
   * 这一位能干什么，不是它从哪儿来；两节两种形态，同一位在一屏上还可能出现两次。
   *
   * **它是渲染函数**：改、删、以及「这一位是运行时的影子，不列」这三件只有这一屏
   * 知道的事要递回去（整段理由在 `@topos/ui` 的 `AgentCatalogSlot` 上）。
   * **不给即由 owner 用已经取得的目录数据画列表**：隔离 iframe 不可能接收 React
   * 渲染函数，命令行宿主也没有 `summon.list`，两者都必须是可见降级而不是空白。
   */
  readonly agentCatalog?: AgentCatalogSlot | undefined;
  /**
   * **已安装的 Agent 小队目录**（卡片网格 + 点开的详情弹窗），同样由宿主渲染。
   *
   * 与上面那一格的区别只有一处：**这一格是渲染函数**，因为编辑动作与「目录该刷新了」
   * 这两件事只有这一屏知道，而 `ReactNode` 递不回去（`@topos/ui` 的 `TeamCatalogSlot`
   * 上写着整段理由）。**不给即退回下面那一行一条的列表**，不是一片空白也不是错误。
   */
  readonly teamCatalog?: TeamCatalogSlot | undefined;
  /**
   * **可以跑任务的运行时有哪些**，同样由宿主递进来（`topos-agent-runtime` D3）。
   *
   * 唯一真相是「Agent 运行时」那一档的配置，而那份配置住在
   * `@topos/plugin-external-agent` 里——这一屏不许引它（CLAUDE.md 只认三条横向依赖，
   * `team → external-agent` 不在其中）。**两个插件的组合发生在组合根**，这里只留位置。
   *
   * **不给即那张运行时表只剩内置加已存档案里的远程**，表单上那行说明会指向运行时
   * 那一档。明确的降级，不是错误——命令行宿主本来就没有这套端口。
   */
  readonly runtimes?: readonly AgentRuntimeOption[] | undefined;
  /** 系统目录选择器；宿主给不出时界面不摆那个按钮（见 `SurfaceContext.onPickFolder`）。 */
  readonly onPickFolder?: (() => Promise<string | undefined>) | undefined;
  /**
   * **开一件新任务并带上这一位 / 这一队。**
   *
   * 小队卡的主动作走的就是它（`topos-agent-ia` D4）：「项目群聊」撤掉之后，
   * 「把一队人用起来」这件事落在这里。**不给即那个主动作禁用**——宿主没有这条路时
   * 摆一个点了没反应的行，比摆一个明说点不了的行更糟。
   */
  readonly onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
}) {
  const { teamEnabled = true, externalEnabled = true } = props;
  const [tab, setTab] = useState<CollaborationTab>('catalog');
  let visibleTab: CollaborationTab = tab;
  if (!teamEnabled) {
    visibleTab = 'external';
  } else if (tab === 'external' && !externalEnabled) {
    visibleTab = 'catalog';
  }
  useEffect(() => {
    if (tab !== visibleTab) {
      setTab(visibleTab);
    }
  }, [tab, visibleTab]);
  /** 此刻开着哪一张创建表单，`undefined` 即两张都没开。 */
  const [builder, setBuilder] = useState<BuilderForm>();
  const [profiles, setProfiles] = useState<readonly AgentProfile[]>(props.initial?.profiles ?? []);
  const [editingAgent, setEditingAgent] = useState<AgentProfile>();
  const [editingTeam, setEditingTeam] = useState<TeamDraft>();
  const [error, setError] = useState(props.initial?.error ?? '');
  const [draftTeams, setDraftTeams] = useState<readonly CollaborationTeam[]>([]);
  const [removedTeams, setRemovedTeams] = useState<ReadonlySet<string>>(new Set());
  /** 「接入远程」那张表开着没有。**只有开与关两态**，那次检查的状态住在表自己那儿。 */
  const [remote, setRemote] = useState(false);
  /**
   * 这一屏上改过几次东西（Agent 与小队**共用一格**）。**它只是一个「变了」的信号**，
   * 不是计数指标——宿主那两块目录据它各自重新取一次清单（`summon.list` 没有推送）。
   *
   * 不拆成两格：宿主那一侧重取的是整份清单（专家与小队一起回来），拆开只会让
   * 「刚建完的那一位在不在目录里」多出一个能答错的问题。
   */
  const [revision, setRevision] = useState(0);
  /**
   * 档案取回来了没有。**空表与"还没回来"必须分得开**：`omits` 的判据来自这批档案，
   * 而第一帧它恒是空表——不分开的话，宿主那片网格会先带着运行时的影子卡画出来，
   * 等取数落地才消失，**每次打开这一页闪一下**。
   *
   * 推送门禁在满负载下抓到过一次，而单跑四次全绿：那不是偶发，是这个窗口本来就在，
   * 平时只是窄到抓不着。
   */
  const [loaded, setLoaded] = useState(props.initial !== undefined);
  const requestId = useRef(0);
  const load = useCallback(async () => {
    if (!teamEnabled) {
      return;
    }
    const currentRequest = ++requestId.current;
    setError('');
    try {
      const nextProfiles = await props.service.listAgents(props.workspaceId);
      if (requestId.current === currentRequest) {
        setProfiles(nextProfiles);
      }
    } catch (reason) {
      if (requestId.current === currentRequest) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      /* 失败也算"问过了"：否则取数一错，这一档就永远空着且没有任何解释。 */
      if (requestId.current === currentRequest) {
        setLoaded(true);
      }
    }
  }, [props.service, props.workspaceId, teamEnabled]);
  useEffect(() => {
    if (teamEnabled && (props.initial === undefined || requestId.current > 0)) {
      void load();
    } else if (!teamEnabled) {
      setProfiles([]);
      setError('');
      setLoaded(false);
    }
    return () => {
      requestId.current += 1;
    };
  }, [load, teamEnabled, props.initial]);
  useEffect(() => {
    if (!teamEnabled) {
      setBuilder(undefined);
    }
    if (!teamEnabled || !externalEnabled) {
      setRemote(false);
    }
  }, [teamEnabled, externalEnabled]);

  const workspaces = props.workspaces ?? [{ id: props.workspaceId, name: props.workspaceId }];
  const workspaceName =
    workspaces.find((item) => item.id === props.workspaceId)?.name ?? props.workspaceId;
  const teams = useMemo(() => {
    const overrides = new Set(draftTeams.map((team) => team.id));
    return [
      ...props.teams.filter((team) => !removedTeams.has(team.id) && !overrides.has(team.id)),
      ...draftTeams.filter((team) => !removedTeams.has(team.id)),
    ];
  }, [draftTeams, props.teams, removedTeams]);
  const builtins = useMemo(
    () => [COORDINATOR, ...props.experts.filter((item) => item.id !== COORDINATOR.id)],
    [props.experts],
  );
  const agents: readonly AgentChoice[] = useMemo(() => {
    const identities = new Map(
      (props.agentIdentities ?? []).map((identity) => [identity.id, identity.displayName]),
    );
    const choices = [
      ...(props.agentIdentities ?? []).map((item) => ({
        id: item.id,
        name: item.displayName,
        description: '小队成员',
        runtime: 'topos',
        canCoordinate: false,
      })),
      ...builtins.map((item) => ({
        id: item.id,
        name: identities.get(item.id) ?? item.displayName ?? item.id,
        description: item.description ?? 'Topos 内置 Agent',
        runtime: 'topos',
        canCoordinate: item.id === COORDINATOR.id,
      })),
      ...profiles.map((item) => ({
        id: item.expert,
        name: identities.get(item.expert) ?? item.displayName,
        description: item.description,
        runtime: item.runtime.kind,
        ...(item.runtime.kind === 'local-cli' ? { provider: item.runtime.provider } : {}),
        canCoordinate: item.runtime.kind === 'topos',
      })),
    ];
    return [...new Map(choices.map((item) => [item.id, item])).values()];
  }, [builtins, profiles, props.agentIdentities]);
  /**
   * **列在 Agent 那一档上的自建档案。** 运行时的影子不在其列
   * （`topos-agent-modal-builders` D1，判据整段写在 `isRuntimeShadow` 上）。
   *
   * **只挡「列不列」**：`profiles` 那一份原样留着给编辑表单与小队成员表用——
   * 存量文件不迁移、不删除，用户自己放在 `agents/` 下的东西由用户决定去留。
   */
  const listedProfiles = useMemo(
    () => profiles.filter((profile) => !isRuntimeShadow(profile)),
    [profiles],
  );
  const shadowIds = useMemo(
    () => new Set(profiles.filter(isRuntimeShadow).map((profile) => profile.id)),
    [profiles],
  );
  const catalogAgentCount = builtins.length + listedProfiles.length;
  const catalogAgents: readonly CatalogAgent[] = useMemo(() => {
    const entries = [
      ...builtins.map((item) => ({
        id: item.id,
        name: item.displayName ?? item.id,
        description: item.description,
        runtime: 'topos',
        workspace: false,
      })),
      ...listedProfiles.map((item) => ({
        id: item.id,
        name: item.displayName,
        description: item.description,
        runtime: item.runtime.kind,
        ...(item.runtime.kind === 'local-cli' ? { provider: item.runtime.provider } : {}),
        workspace: true,
      })),
    ];
    return [...new Map(entries.map((item) => [item.id, item])).values()];
  }, [builtins, listedProfiles]);
  const saveTeam = async (draft: TeamDraft, avatar?: AvatarUpload) => {
    if (avatar === undefined) {
      await props.service.saveTeam(props.workspaceId, draft);
    } else {
      await props.service.saveTeam(props.workspaceId, draft, avatar);
    }
    setDraftTeams((current) => [
      ...current.filter((team) => team.id !== draft.name),
      {
        id: draft.name,
        displayName: draft.displayName,
        description: draft.description,
        members: draft.members.map((member) => member.expert),
        // 刚落进 `<ws>/teams/`：它就是工作区自己那一份，编辑与删除都落得下去。
        source: 'team-md',
        removable: true,
      },
    ]);
    setRemovedTeams((current) => {
      const next = new Set(current);
      next.delete(draft.name);
      return next;
    });
    setEditingTeam(undefined);
    setRevision((current) => current + 1);
    setBuilder(undefined);
    setTab('teams');
  };
  const editTeam = async (id: string) => {
    setError('');
    try {
      setEditingTeam(await props.service.readTeam(props.workspaceId, id));
      setTab('teams');
      setBuilder('team');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };
  /*
   * **判据与动作合在一格递给宿主**（`TeamCatalogSlotProps.editActionOf`）：
   * 给得出函数即那张卡上摆编辑，给不出即不摆。判定仍只有 `teamEditable` 那一处。
   */
  const editActionOf = (team: TeamCatalogEntry): (() => void) | undefined =>
    teamEditable(team)
      ? () => {
          void editTeam(team.id).catch(() => undefined);
        }
      : undefined;
  const teamRemoveActionOf = (entry: TeamCatalogEntry): (() => Promise<void>) | undefined => {
    const team = teams.find((item) => item.id === entry.id);
    return team === undefined || !teamEditable(team) ? undefined : () => removeTeam(team);
  };
  const removeTeam = async (team: CollaborationTeam) => {
    setError('');
    try {
      await props.service.removeTeam(props.workspaceId, team.id);
      setDraftTeams((current) => current.filter((item) => item.id !== team.id));
      setRemovedTeams((current) => new Set(current).add(team.id));
      setRevision((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };
  /**
   * 删掉一位自建 Agent。**目录跟着重取一次**：那片网格是宿主按 `summon.list` 画的，
   * 不发这个信号的话，用户确认删除之后那张卡还在屏幕上。
   */
  const removeAgent = async (profile: AgentProfile) => {
    setError('');
    try {
      await props.service.removeAgent(props.workspaceId, profile.id);
      await load();
      setRevision((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      throw reason;
    }
  };
  /**
   * 这一位是这个工作区自己建的哪一份档案；随应用提供的那些回 `undefined`。
   *
   * **改与删都从这一处找人**：宿主那张卡上只有一个标识，而改要一整份档案、
   * 删要那份档案的 id。两处各查一遍的话，其中一处漏了判"找没找到"就会在
   * 随应用提供的卡上摆出一枚必然失败的入口。
   */
  const ownProfileOf = (agent: AgentCatalogEntry): AgentProfile | undefined =>
    listedProfiles.find((profile) => profile.id === agent.id);
  const agentEditActionOf = (agent: AgentCatalogEntry): (() => void) | undefined => {
    const profile = ownProfileOf(agent);
    return profile === undefined
      ? undefined
      : () => {
          setEditingAgent(profile);
          setBuilder('agent');
        };
  };
  const agentRemoveActionOf = (agent: AgentCatalogEntry): (() => Promise<void>) | undefined => {
    const profile = ownProfileOf(agent);
    return profile === undefined ? undefined : () => removeAgent(profile);
  };
  /**
   * **那一枚动作一直在**：表单是弹窗，身后这一屏没被顶掉，把它收起来只会让用户
   * 关掉弹窗后发现按钮凭空消失了一下（`topos-agent-modal-builders` D3）。
   */
  const runAction = (): void => {
    if (visibleTab === 'catalog') {
      setEditingAgent(undefined);
      setBuilder('agent');
    } else if (visibleTab === 'teams') {
      setEditingTeam(undefined);
      setBuilder('team');
    } else {
      setRemote(true);
    }
  };
  let renderedAgentCatalog: ReactNode;
  if (props.agentCatalog === undefined) {
    renderedAgentCatalog = (
      <AgentCatalogView
        agents={catalogAgents}
        onEdit={(agent) => {
          const profile = listedProfiles.find((item) => item.id === agent.id);
          if (profile !== undefined) {
            setEditingAgent(profile);
            setBuilder('agent');
          }
        }}
        onDelete={async (agent) => {
          const profile = listedProfiles.find((item) => item.id === agent.id);
          if (profile !== undefined) {
            await removeAgent(profile);
          }
        }}
      />
    );
  } else if (!loaded) {
    renderedAgentCatalog = null;
  } else {
    renderedAgentCatalog = props.agentCatalog({
      omits: (agent) => shadowIds.has(agent.id),
      editActionOf: agentEditActionOf,
      removeActionOf: agentRemoveActionOf,
      revision,
    });
  }

  return (
    <section className={styles.workbench} data-view="agent-collaboration">
      {error === '' ? null : (
        <Alert className={styles.pageAlert ?? ''} type="error" showIcon message={error} />
      )}
      {/*
       * **页标题不在这一屏上**（`topos-agent-modal-builders`）。
       *
       * 它从前是这里一个 `<h1>`，因为実主那条工作栏对 `layout: 'workbench'` 整条不画。
       * 而全仓其余几页的标题都由那条栏出（一个 `<span>`）——同一件事两个主人，
       * 字号对齐过一次，标签不同仍然看得出来。现在这一页也走那一处
       * （`@topos/app` 的 `AppWorkbar`，里面写着当初为什么不画、以及那个理由为何失效）。
       *
       * 标题底沿到这一行页签之间的距离由宿主正文上内边距与根容器的负上边距共同
       * 校准；“窗口顶到标题”那一带跟着标题一起归了工作栏。
       */}
      {/*
       * **三档平铺，不保留分组**（D1）：三项都是"在智能体这件事里切一个面"，
       * 而一行页签里再摆一个分组标题，是把竖排导航的形状硬塞进横排。
       *
       * `onTabClick` 与 `onChange` 都接：`onChange` 只在 key 真变了才发，重复点当前
       * 这一档时它不发——不接前者的话，那一下点了没反应。
       */}
      {/*
       * **那一枚动作摆在页签栏里，与插件页、定时任务页同一个位置**（用户要求）。
       *
       * 它从前在标题那一行的右端：同一个产品里，用户在插件页伸手去页签栏那一端，
       * 到这一页要抬到标题行去找同一类东西。**跟着当前页签换**这条没变（D5）——
       * 摆一枚在这一档上没有意义的按钮，比不摆更糟。
       *
       * **仍是主按钮**（`type="primary"`）：插件页那条带上摆的是工具（搜索、筛选、
       * 装一份技能），没有唯一的主动作，因此它们都是次级；这一页那一枚是这一档的
       * 主动作，降成描边等于这一页没有主动作。定时任务页那条带上的「对话创建」
       * 本来就是主按钮，同一条带上主次共存在本仓已有先例。
       */}
      <PaneTabs
        className={styles.tabs ?? ''}
        activeKey={visibleTab}
        destroyOnHidden
        tabBarExtraContent={
          teamEnabled ? (
            <Button
              type="primary"
              icon={<Plus size={14} />}
              data-pane-action={visibleTab}
              onClick={runAction}
              children={TAB_ACTIONS[visibleTab]}
            />
          ) : null
        }
        onTabClick={(key) => setTab(key as CollaborationTab)}
        onChange={(key) => setTab(key as CollaborationTab)}
        items={[
          {
            key: 'catalog',
            label: <TabLabel tab="catalog" icon={Robot} label="Agent" count={catalogAgentCount} />,
            children: (
              <section className={styles.view} data-collaboration-view="catalog">
                {/*
                 * **一片网格，没有组头**（`topos-agent-modal-builders` D2）。
                 *
                 * 这里从前是两节：上节宿主递来的成品包，下节这一屏自己画的一张表。
                 * 用户挑人时关心的是这一位能干什么，不是它从哪儿来；两节两种形态，
                 * 同一位（宿主的清单本来就把自建档案一起摆出来）还会在一屏上出现两次。
                 *
                 * **两类仍然分得出来，靠的是操作入口在不在场**，不靠一个组头：
                 * 随应用提供的那些正文住在包里、`team.agents.save` 只写 `<ws>/agents/`，
                 * 改不动也删不掉，于是 `editActionOf` / `removeActionOf` 对它们回
                 * `undefined`，那张卡上不摆这两枚。
                 *
                 * **宿主不给即 owner 自己画列表**：独立 surface 的 iframe 不可能接收
                 * React 渲染函数；数量与正文必须来自同一份可序列化目录。
                 */}
                {renderedAgentCatalog}
              </section>
            ),
          },
          {
            key: 'teams',
            label: (
              <TabLabel tab="teams" icon={UsersThree} label="Agent 小队" count={teams.length} />
            ),
            children: (
              <TeamCatalogView
                teams={teams}
                agents={agents}
                {...(props.teamCatalog === undefined
                  ? {}
                  : {
                      catalog: props.teamCatalog({
                        editActionOf,
                        removeActionOf: teamRemoveActionOf,
                        revision,
                      }),
                    })}
                {...(props.onSummonTask === undefined
                  ? {}
                  : {
                      onStart: (team: CollaborationTeam) => {
                        props.onSummonTask?.(
                          {
                            provider:
                              team.source === 'package'
                                ? EXPERT_PACKAGE_SUMMON_PROVIDER
                                : TEAM_SUMMON_PROVIDER,
                            id: team.id,
                          },
                          '',
                        );
                      },
                    })}
                onEdit={(team) => editTeam(team.id)}
                onDelete={removeTeam}
              />
            ),
          },
          {
            key: 'external',
            label: <TabLabel tab="external" icon={Cloud} label="Agent 运行时" />,
            children: (
              <div className={styles.view} data-collaboration-view="external">
                {/* 本机运行时的档案页由提供它的插件自己出页面（design §23.15 裁定 ③），这一档只剩接入远程。 */}
                {teamEnabled ? (
                  <RemoteAgentDialog
                    open={remote}
                    workspaceId={props.workspaceId}
                    service={props.service}
                    onClose={() => setRemote(false)}
                    /*
                     * 存成功之后**落到 Agent 页**：新接进来的这一位就在那片目录里。
                     * 停在原地的话，用户看着弹窗关掉，而屏幕上没有一处说得出它去了哪。
                     */
                    onSaved={() => {
                      setRemote(false);
                      void load();
                      setRevision((current) => current + 1);
                      setTab('catalog');
                    }}
                  />
                ) : null}
              </div>
            ),
          },
        ].filter((item) => (item.key === 'external' ? externalEnabled : teamEnabled))}
      />
      {/*
       * **两张创建表单摆在页签之外**（`topos-agent-modal-builders` D3）。
       *
       * 它们是弹窗，不是某一档的正文——写进 `items` 里的话会被 `destroyOnHidden`
       * 连同那一档一起卸掉，而弹窗本来就该压在整屏之上。摆在这里还顺带守住了
       * 「一屏只有一处标题头」：弹窗渲染在 `document.body` 上的浮层里。
       */}
      {teamEnabled && builder === 'agent' ? (
        <AgentEditorView
          initialProfile={editingAgent}
          workspaceName={workspaceName}
          profiles={profiles}
          workspaceId={props.workspaceId}
          service={props.service}
          {...(props.runtimes === undefined ? {} : { runtimes: props.runtimes })}
          {...(props.onPickFolder === undefined ? {} : { onPickFolder: props.onPickFolder })}
          /*
           * **存完要让宿主那片目录重取一次**：它按 `summon.list` 画，而那份清单没有推送。
           * 少了这一笔，用户刚建完一位 Agent、弹窗关掉，网格里找不到它。
           */
          onSaved={() => {
            void load();
            setRevision((current) => current + 1);
          }}
          onDone={() => setBuilder(undefined)}
        />
      ) : null}
      {teamEnabled && builder === 'team' ? (
        <TeamBuilder
          agents={agents}
          initial={editingTeam}
          workspaceName={workspaceName}
          /*
           * **这一行就是「Wire」那一步。** `AvatarField` 接不上上传口时整段头像入口
           * 不出现——那条降级是对的（不摆点了没反应的按钮），但它也让"接线漏了"
           * 与"故意不接"在屏幕上一模一样，两边的用例还都绿着。
           * 由 `team-avatar-wire.test.tsx` 从最外层钉住。
           */
          avatarEnabled
          onClose={() => setBuilder(undefined)}
          onSave={saveTeam}
        />
      ) : null}
    </section>
  );
}

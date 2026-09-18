import { ExternalConnectorCenter } from '@/features/connectors/index.js';
import { type ConnectorPort } from '@/features/connectors/model/index.js';
import type { SummonRef } from '@topos/core/protocol';
import { Button, Tabs } from 'antd';
import { Link, Plug, PuzzlePiece, Robot, UsersThree } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { PLUGIN_DEV_SKILL } from '@/features/capabilities/data/index.js';
import { CapabilityPane, KernelPluginPane } from '@/features/capabilities/index.js';
import {
  type KernelPluginListing,
  type KernelPluginRemoval,
  type KernelPluginRevocation,
  type RejectedSlashCommand,
} from '@/features/capabilities/model/index.js';
import { McpCenter } from '@/features/mcp/index.js';
import { ExternalAgentCenter, type ExternalAgentPort } from '@/features/external-agent/index.js';
import { type McpPort } from '@/features/mcp/model/index.js';
import type { DormantSkillsPort, SummonPort } from '@/features/skill-catalog/application/index.js';
import {
  AssetEditor,
  CatalogTools,
  SkillCatalog,
  SkillInstaller,
  SummonCatalogPane,
  TeamCatalog,
  catalogItemsOf,
} from '@/features/skill-catalog/index.js';
import type { InstallSkill, SummonCard } from '@/features/skill-catalog/model/index.js';
import { type AssetKind } from '@/features/skill-catalog/model/index.js';
import { type ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import { type CapabilityRow } from '@/platform/host/contracts/capability-listings.js';
import { type ListedModel } from '@/platform/host/contracts/model-listings.js';
import { BRAND_NAME } from '../../shared/lib/brand.js';
import styles from '../../shared/ui/panes.module.css';

/**
 * 起始页。**填过称呼就用它打招呼**——引导页问的那一句，用户在这里第一次看到回报；
 * 没填过（或跳过了）就退回产品名，不编一个"朋友""亲"出来。
 */
export function Launchpad(props: { userName?: string | undefined }) {
  const name = (props.userName ?? '').trim();
  return (
    <section data-view="launchpad" data-empty-thread="false" className={styles.launchpad}>
      <h1 className={styles.title} data-launchpad-greeting={name === '' ? 'none' : name}>
        {name === '' ? '今天想推进什么？' : `${name}，今天想推进什么？`}
      </h1>
      <p className={styles.hint} data-launchpad-description="true">
        {BRAND_NAME} 会结合当前工作区、文件与能力，持续完成这项工作
      </p>
    </section>
  );
}

const NO_ASSETS: readonly ListedAsset[] = [];

/**
 * 技能页的筛选与目录条目，**按输入记住**：这几页挂在根组件下，后台任务流式输出时每一帧
 * 都随之重渲，而数百个条目每个都要比三个字段。
 */
function useListedCatalog(
  allSkills: readonly ListedAsset[] | undefined,
  allExperts: readonly ListedAsset[] | undefined,
  origin: 'all' | 'builtin' | 'user' | 'workspace',
  query: string,
) {
  const skills = useMemo(
    () => (allSkills ?? NO_ASSETS).filter((skill) => originMatches(skill, origin)),
    [allSkills, origin],
  );
  const experts = allExperts ?? NO_ASSETS;
  const listed = useMemo(
    () => catalogItemsOf(experts, skills, [], query),
    [experts, skills, query],
  );
  return { skills, listed };
}

function originMatches(
  skill: ListedAsset,
  origin: 'all' | 'builtin' | 'user' | 'workspace',
): boolean {
  if (origin === 'all') {
    return true;
  }
  if (origin === 'builtin') {
    return skill.origin === undefined;
  }
  return skill.origin === origin;
}

// eslint-disable-next-line complexity -- 插件页按能力来源渐进展示，可选端口均需独立降级。
export function ConnectorsPane(props: {
  /** 技能与专家带描述：一排光秃秃的标识符看不出各是干什么的。 */
  skills?: readonly ListedAsset[];
  experts?: readonly ListedAsset[];
  /** 工作流只有名字：`workflow.list` 扫目录（坏模板也要列出来），拿不到描述。 */
  workflows?: readonly string[];
  /**
   * 各个能力块。**与内核级插件分开的字段**，不是同一张表的两半——见 `CapabilityPane`。
   */
  capabilities?: readonly CapabilityRow[];
  /**
   * 可选的模型档案。能力卡片的模型摘要与配置弹窗使用这份清单；指派仍跟着插件走，
   * 不让用户去「设置 → 模型」寻找另一处入口。
   */
  models?: readonly ListedModel[] | undefined;
  /** 给一块能力指派（或取消指派）模型。**不给即只显示不给改**。 */
  onSetCapabilityModel?:
    ((id: string, key: string, profileId: string | null) => boolean | Promise<boolean>) | undefined;
  /**
   * **内核级插件**：运行时从 `<home>/plugins/` 装进来的那些。与能力块分开
   * （见 `KernelPluginPane`），它唯一的闸是用户的一次点头。**空表即整组不出现**。
   */
  kernelPlugins?: KernelPluginListing | undefined;
  /**
   * 插件带来了、但**没生效**的那些斜杠命令，各带一句宿主写的理由。
   *
   * **摆在这一页而不是输入框旁边**：用户装了插件、命令没出现，他来的是这一页；
   * 而输入框旁边那条提示只有一格，几条被拒会互相盖掉，最后只剩一条。
   * **不给即那一组不出现**，不是摆一块"暂无"。
   */
  commandRejections?: readonly RejectedSlashCommand[] | undefined;
  /** 批准并加载一个内核插件。**不给即只能看不能批**——那正是"拒绝是默认"。 */
  onApproveKernelPlugin?: ((id: string, digest: string) => void) | undefined;
  /**
   * 停用一个内核插件：把一次点头收回去。
   *
   * 与上面那条分成两个字段而不是一个开关：两者的后果完全不对称（一个是授予 core
   * 的全部权限，一个是撤销），措辞、确认文案与失败时该说的话都不一样。
   */
  onRevokeKernelPlugin?: ((id: string) => Promise<KernelPluginRevocation | undefined>) | undefined;
  onRemoveKernelPlugin?: ((id: string) => Promise<KernelPluginRemoval | undefined>) | undefined;
  /**
   * 这个工作区里**登记了哪些团队**。它是一份静态目录，与黑板无关——黑板是会话级的
   * 运行时产物，长在对话流里（`TeamBoard.tsx`）。两者此前混在这一档里，而 `teams`
   * 只参与"这一档出不出现"的判断、从没被画出来：登记了团队的用户点进去是一片空白。
   */
  teams?: readonly string[];
  /**
   * 取一份资产的正文。**不给即点不开**——没有这个能力就别让卡片装成可点。
   */
  onReadAsset?: ((kind: AssetKind, name: string) => Promise<string | undefined>) | undefined;
  onWriteAsset?: ((kind: AssetKind, name: string, body: string) => void) | undefined;
  /** 删除可写来源中的资产。内置资产不会带删除标记，因此不会出现入口。 */
  onRemoveAsset?: ((kind: AssetKind, name: string) => Promise<boolean | void>) | undefined;
  /**
   * 取一份团章。**与 `onReadAsset` 分开**：团队不是可编辑资产（宿主没有
   * `team.write`），走同一条路就得给它配一个"保存到当前工作区"的按钮——
   * 而那个按钮点下去必然失败。
   */
  onReadTeam?: ((name: string) => Promise<string | undefined>) | undefined;
  /** 拨一个能力块。**不给即整组只读**——摆一个点了没反应的开关比不摆更糟。 */
  onSetCapabilityEnabled?: ((id: string, enabled: boolean) => void) | undefined;
  /**
   * 装一份技能：上传压缩包，或指定本机一个已有目录。
   * **不给即不摆入口**——摆了就是一个点了必然失败的按钮。
   */
  onInstallSkill?: InstallSkill | undefined;
  /**
   * 「开发插件」。**交出去的是那份技能的标识**，由调用方把它选进输入框——
   * 这一层不知道输入框在哪，也不该知道。**不给即不摆按钮。**
   */
  onDevelopPlugin?: ((skill: string) => void) | undefined;
  /** 将技能加入新任务的输入框，不自动发送。 */
  onUseSkill?: ((skill: string) => void) | undefined;
  /** 用户级 MCP 服务。外部能力与技能、插件在同一管理入口并列呈现。 */
  mcp?: McpPort | undefined;
  externalAgents?: ExternalAgentPort | undefined;
  connectors?: ConnectorPort | undefined;
  onConnectorDraft?: ((text: string, workspaceId: string) => void) | undefined;
  /**
   * **召唤目录**：这台机器上召唤得动的专家与专家团（D5 那两个页签）。
   *
   * ## 这是一次回滚，而「这次为什么不一样」得说清
   *
   * 下面 `defaultTab` 那行注释记着上一轮的裁决：「流程与专家两个页签都已撤（专家
   * 不再由用户手工挑）」。撤的是**专家配置卡**（`<ws>/experts/*.json`）那一档——
   * 它要求用户在还没开始干活时就答"该派谁"，而那正是他要 Topos 替他判断的事；何况
   * 那一挑只往输入框插一段文本，运行时一切照旧。
   *
   * 这两个页签摆的是**专家包**（有正文、有成员表、有自带技能），三点都不一样：
   *
   *  1. 两个 id 空间不相交（`summon.ts` 头注释那张表）；
   *  2. 选中是一次真的状态变更（`summon.select`）：装谁的正文、进谁的技能；
   *  3. **模型召唤不了自己**——这是用户唯一够得着专家包的地方，不摆等于那批资产不可达。
   *
   * **不给即两档整个不出现**，上一轮那条裁决在"没有召唤"的世界里一个字没变。
   */
  summon?: SummonPort | undefined;
  /**
   * **装着、但技能页上这一刻一条都看不见**的那些自带技能。
   *
   * 自带技能跟着主人走（召唤了谁，谁的技能才进目录）之后，用户装了 15 个专家包、
   * 32 份自带技能，技能页上一份都不出现——而那是**一片正常的空白**，没有任何一处
   * 报错。design.md 逐字预言过用户会问的那句话：「我装了这个专家，为什么技能页上
   * 没有他的技能」，并把这一句写进了那条裁决的做完判据。
   *
   * **不给即那一句不出现**，不是摆一句「另有 0 个」。
   */
  dormantSkills?: DormantSkillsPort | undefined;
  /**
   * 从目录页召唤一位：**开一个新任务**，把他召到那一个上，并把开场白（第二个入参）
   * 填进输入框。
   *
   * **与 `summon.onSummon` 是两条路，刻意不共用**：那一条是"这一次运行带谁"，
   * 落在**当前**会话上，`/`、`+`、芯片三处用的都是它——用户在那三处正打着字，
   * 顺手给他新建一个任务会把草稿丢掉。目录页那一下不一样，他要的是"从这一位开始
   * 一件新的事"。**不给即目录页里那条召唤通栏不摆**（详情仍看得），不退回另一条。
   */
  onSummonTask?: ((ref: SummonRef, prompt: string) => void) | undefined;
  /** 删除第三方专家/专家团，或当前工作区创建的专家团。 */
  onRemoveSummon?: ((ref: SummonRef) => Promise<boolean | void>) | undefined;
  /** 从工作流路由进来时停在技能档——流程与专家两个页签都已撤（专家不再由用户手工挑）。 */
  defaultTab?: 'skills' | 'plugins' | 'mcp' | 'connectors' | 'external-agents';
  /** 主页面拆分后的展示范围；省略时保留完整目录，供嵌入场景兼容。 */
  page?: 'all' | 'plugins' | 'experts';
}) {
  const page = props.page ?? 'all';
  const [tab, setTab] = useState<string>(
    props.defaultTab ?? (page === 'plugins' ? 'plugins' : 'skills'),
  );
  const [query, setQuery] = useState('');
  const [origin, setOrigin] = useState<'all' | 'builtin' | 'user' | 'workspace'>('all');
  const [installing, setInstalling] = useState(false);
  const [editing, setEditing] = useState<{ kind: AssetKind; name: string; body: string } | null>(
    null,
  );
  const openAsset = (kind: AssetKind, name: string): void => {
    void openAssetEditor(kind, name, props.onReadAsset, setEditing);
  };
  const editable = props.onReadAsset !== undefined;
  const onOpen = editable ? { onOpen: openAsset } : {};
  const teams = props.teams ?? [];
  const { listed } = useListedCatalog(props.skills, props.experts, origin, query);
  useCatalogRefresh(props.summon?.onOpen, props.dormantSkills?.onOpen);
  const expertTab = summonTabKeyOf(props.summon);
  const refreshPluginCatalogs = (): void => {
    props.summon?.onOpen?.();
    props.dormantSkills?.onOpen?.();
  };
  const removeSummon =
    props.onRemoveSummon === undefined
      ? undefined
      : async (ref: SummonRef): Promise<boolean | void> => {
          const removed = await props.onRemoveSummon?.(ref);
          if (removed === true) {
            refreshPluginCatalogs();
          }
          return removed;
        };
  const removeKernelPlugin =
    props.onRemoveKernelPlugin === undefined
      ? undefined
      : async (id: string): Promise<KernelPluginRemoval | undefined> => {
          const removed = await props.onRemoveKernelPlugin?.(id);
          if (removed !== undefined) {
            refreshPluginCatalogs();
          }
          return removed;
        };
  return (
    <section
      data-view={page === 'experts' ? 'expert-skills' : 'plugins'}
      className={styles.pluginPage}
    >
      <Tabs
        className={styles.pluginTabs ?? ''}
        activeKey={tab}
        onChange={setTab}
        tabBarExtraContent={
          <CatalogTools
            tab={tab}
            query={query}
            onQuery={setQuery}
            origin={origin}
            onOrigin={setOrigin}
            installed={(props.skills ?? []).length}
            {...(props.onDevelopPlugin === undefined
              ? {}
              : {
                  onDevelopPlugin: () => {
                    props.onDevelopPlugin?.(PLUGIN_DEV_SKILL);
                  },
                })}
            {...(props.onInstallSkill === undefined
              ? {}
              : {
                  onUploadSkill: () => {
                    setInstalling(true);
                  },
                })}
          />
        }
        items={[
          ...(page === 'plugins'
            ? []
            : [
                {
                  key: 'skills',
                  label: (
                    <span className={styles.tabLabel} data-tab="skills">
                      <PuzzlePiece size={14} />
                      技能
                    </span>
                  ),
                  children: (
                    <>
                      <DormantSkillsNote
                        dormant={props.dormantSkills}
                        {...(expertTab === undefined
                          ? {}
                          : {
                              onOpenExperts: () => {
                                setTab(expertTab);
                              },
                            })}
                      />
                      <SkillCatalog
                        onUse={props.onUseSkill}
                        items={listed.skills}
                        {...onOpen}
                        {...(props.onRemoveAsset === undefined
                          ? {}
                          : { onRemove: props.onRemoveAsset })}
                      />
                    </>
                  ),
                },
              ]),
          ...(page === 'experts'
            ? []
            : [
                {
                  key: 'plugins',
                  label: (
                    <span
                      className={styles.tabLabel}
                      data-tab="plugins"
                      data-audit-before-enable="true"
                    >
                      <PuzzlePiece size={14} />
                      插件
                    </span>
                  ),
                  /*
                   * **两组，不是一张表。** 上面是待批的内核级插件（运行时从
                   * `<home>/plugins/` 发现，批一次即 `import`，**收不回来**），下面是随
                   * Topos 一起编译进来的能力块（停用 = 下次运行不装，随时拨得回来）。
                   * 两者同进程、同信任级，分开画的理由写在 `CapabilityPane` 的头上。
                   */
                  children: (
                    <>
                      {/*
                       * **内核级插件排在最前**：它是这一页上唯一一组"点一下就获得
                       * core 全部权限"的东西，而待批的那些正是用户来这一页要处理的事。
                       */}
                      <KernelPluginPane
                        plugins={props.kernelPlugins?.plugins ?? []}
                        rejected={props.kernelPlugins?.rejected ?? []}
                        commandRejections={props.commandRejections ?? []}
                        {...(props.onApproveKernelPlugin === undefined
                          ? {}
                          : { onApprove: props.onApproveKernelPlugin })}
                        {...(props.onRevokeKernelPlugin === undefined
                          ? {}
                          : { onRevoke: props.onRevokeKernelPlugin })}
                        {...(removeKernelPlugin === undefined
                          ? {}
                          : { onRemove: removeKernelPlugin })}
                      />
                      <CapabilityPane
                        capabilities={props.capabilities ?? []}
                        models={props.models ?? []}
                        {...(props.onSetCapabilityEnabled === undefined
                          ? {}
                          : { onSetEnabled: props.onSetCapabilityEnabled })}
                        {...(props.onSetCapabilityModel === undefined
                          ? {}
                          : { onSetModel: props.onSetCapabilityModel })}
                      />
                    </>
                  ),
                },
              ]),
          ...(page === 'experts' || props.externalAgents === undefined
            ? []
            : [
                {
                  key: 'external-agents',
                  label: (
                    <span className={styles.tabLabel} data-tab="external-agents">
                      <Robot size={14} />
                      外部 Agent
                    </span>
                  ),
                  children: <ExternalAgentCenter port={props.externalAgents} />,
                },
              ]),
          ...(page === 'experts' || props.mcp === undefined
            ? []
            : [
                {
                  key: 'connectors',
                  label: (
                    <span className={styles.tabLabel} data-tab="connectors">
                      <Link size={14} />
                      连接器
                    </span>
                  ),
                  children: <ExternalConnectorCenter port={props.mcp} />,
                },
                {
                  key: 'mcp',
                  label: (
                    <span className={styles.tabLabel} data-tab="mcp">
                      <Plug size={14} />
                      MCP
                    </span>
                  ),
                  children: <McpCenter port={props.mcp} />,
                },
              ]),
          /*
           * **只看这个工作区登记了什么。** 这一档是目录，判据就是目录里有没有东西。
           * 此前它还认"有没有人在跑"，于是一个没登记任何团队的会话会撑出一档
           * ——而那一档里摆的是运行时看板，与它旁边三档（技能、专家、插件）
           * 是两种东西。人在哪现在写在对话流里（`TeamBoard.tsx`）。
           */
          /*
           * **召唤那两档由数据点亮**：一位都装不到时不摆一个点进去是空的页签。
           * 抽成一个函数是因为两档只差三个字，写两遍必然有一处漏改（`+` 号那一档
           * 上一轮就是这么散掉的）。
           */
          ...(page === 'plugins'
            ? []
            : summonTabs(props.summon, query, props.onSummonTask, removeSummon)),
          ...(page !== 'plugins' && teams.length > 0
            ? [
                {
                  key: 'teams',
                  label: (
                    <span className={styles.tabLabel} data-tab="teams">
                      <UsersThree size={14} />
                      团队
                    </span>
                  ),
                  children: (
                    <TeamCatalog
                      teams={teams}
                      {...(props.onReadTeam === undefined ? {} : { onReadTeam: props.onReadTeam })}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
      {editing === null ? null : (
        <AssetEditor
          kind={editing.kind}
          name={editing.name}
          body={editing.body}
          readOnly={
            editing.kind === 'skill' &&
            editing.name !== '' &&
            !(props.skills ?? []).some(
              (skill) =>
                skill.name === editing.name &&
                skill.origin === 'workspace' &&
                skill.preset !== true,
            )
          }
          displayName={
            (props.skills ?? []).find((skill) => skill.name === editing.name)?.displayName
          }
          onSave={(body, name) => {
            setEditing(null);
            props.onWriteAsset?.(editing.kind, name, body);
          }}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
      {props.onInstallSkill === undefined ? null : (
        <SkillInstaller
          open={installing}
          installed={(props.skills ?? []).map((one) => one.name)}
          onInstall={props.onInstallSkill}
          onClose={() => {
            setInstalling(false);
          }}
        />
      )}
      <div data-store="false" data-remote-catalog="false" hidden />
    </section>
  );
}

/**
 * **这一页一露面就把两份目录重新取一次。**
 *
 * `summon-commands.ts` 上写着「每次打开选择器都重新取……模型可以在会话中途装上
 * 一个新的专家包」——那句话此前只在 `/` 与 `+` 两条路上成立。目录页从不刷新的现象是：
 * 用户让模型装完一个专家包、打开「专家」页签，那位不在，敲一下 `/` 才会出现。
 *
 * **挂在这一页露面上，不挂在某个页签被点上**：一位都装不到时那一档整个不摆
 * （`summonTabs` 的 `filter`），"点进去再刷新"对刚装上的第一个包永远走不通。
 *
 * 两个回调都用 ref 拿：调用方每次渲染都新造一个闭包，进依赖数组就是每渲染一次取一次。
 */
function useCatalogRefresh(
  openSummon: (() => void) | undefined,
  openDormant: (() => void) | undefined,
): void {
  const summonRef = useRef(openSummon);
  summonRef.current = openSummon;
  const dormantRef = useRef(openDormant);
  dormantRef.current = openDormant;
  useEffect(() => {
    summonRef.current?.();
    dormantRef.current?.();
  }, []);
}

/**
 * 「另有 N 个技能……」那一句该跳到哪一档。
 *
 * **专家优先，没有专家档就落到专家团那一档**：自带技能既可能来自单专家包、也可能
 * 来自专家团包，而只装了团的机器上「专家」那一档根本不存在——写死跳它就是一个
 * 点了没反应的按钮。两档都没有时给 `undefined`，那句话仍在，只是不摆跳转。
 */
function summonTabKeyOf(summon: SummonPort | undefined): string | undefined {
  if (summon === undefined) {
    return undefined;
  }
  if (summon.experts.length > 0) {
    return 'summon-experts';
  }
  return summon.teams.length > 0 ? 'summon-teams' : undefined;
}

/**
 * **「另有 N 个技能随已装专家提供」**（`topos-expert-market` 第 5 步的做完判据）。
 *
 * 自带技能跟着主人走之后，用户装了一批专家包、技能页上一份都不出现，而那是一片
 * 正常的空白：没有任何一处报错，也没有任何一句话说得出它们在哪。这一句就是那条
 * 裁决的必要配套——用户的动作是**去技能页找**，不是去专家详情里找。
 *
 * **一个都没有时整句不出现**：「另有 0 个」把一次正常的状态演成了一处缺陷。
 */
function DormantSkillsNote(props: {
  dormant?: DormantSkillsPort | undefined;
  onOpenExperts?: (() => void) | undefined;
}) {
  const count = props.dormant?.count ?? 0;
  if (count === 0) {
    return null;
  }
  return (
    <div className={styles.dormantSkills} data-dormant-skills={String(count)}>
      <span>另有 {count} 个技能由已安装的专家提供，召唤该专家后即可在对话中使用。</span>
      {props.onOpenExperts === undefined ? null : (
        <Button
          type="link"
          size="small"
          data-dormant-skills-open="true"
          onClick={props.onOpenExperts}
        >
          查看专家
        </Button>
      )}
    </div>
  );
}

/** 召唤那两档：专家、专家团。**一位都装不到的那一档整个不出现。** */
function summonTabs(
  summon: SummonPort | undefined,
  query: string,
  onSummonTask: ((ref: SummonRef, prompt: string) => void) | undefined,
  onRemoveSummon: ((ref: SummonRef) => Promise<boolean | void>) | undefined,
) {
  if (summon === undefined) {
    return [];
  }
  const buckets: readonly {
    key: string;
    label: string;
    Icon: typeof Robot;
    cards: readonly SummonCard[];
  }[] = [
    { key: 'summon-experts', label: '专家', Icon: Robot, cards: summon.experts },
    { key: 'summon-teams', label: '专家团', Icon: UsersThree, cards: summon.teams },
  ];
  return buckets
    .filter((bucket) => bucket.cards.length > 0)
    .map((bucket) => {
      const Icon = bucket.Icon;
      return {
        key: bucket.key,
        label: (
          <span className={styles.tabLabel} data-tab={bucket.key}>
            <Icon size={14} />
            {bucket.label}
          </span>
        ),
        children: (
          <SummonCatalogPane
            cards={bucket.cards}
            query={query}
            {...(onSummonTask === undefined ? {} : { onSummon: onSummonTask })}
            {...(onRemoveSummon === undefined ? {} : { onRemove: onRemoveSummon })}
          />
        ),
      };
    });
}

/**
 * 读到正文才打开编辑器。
 *
 * **读不到就不开**：弹一个空的编辑器等于给用户递上一把刀——他点一下保存，
 * 那份资产就被一个空文件盖掉了。
 */
async function openAssetEditor(
  kind: AssetKind,
  name: string,
  read: ((kind: AssetKind, name: string) => Promise<string | undefined>) | undefined,
  setEditing: (value: { kind: AssetKind; name: string; body: string }) => void,
): Promise<void> {
  const body = await read?.(kind, name);
  if (body === undefined) {
    return;
  }
  setEditing({ kind, name, body });
}

/**
 * **召唤**：把这一段对话的主体换成某个专家或专家团（`topos-expert-market` D4，第 8 步）。
 *
 * 本模块只回答两个问题——**召唤得动谁**、**召唤了之后拿到什么**。
 * 「这一段带着谁」这个状态住在 `session-team.ts`，装配住在 `run-wiring.ts`。
 *
 * ## 召唤的对象是**包**，不是 `<ws>/experts/*.json` 那种配置卡
 *
 * 本仓里有两种叫「专家」的东西，它们不是同一种：
 *
 * | | `ExpertConfig`（`<ws>/experts/*.json`） | 专家包（`expert.json` + `agents/*.md`） |
 * | --- | --- | --- |
 * | 有什么 | 工具白名单 / 模式 / 档位 | **正文**、成员表、自带技能 |
 * | 没什么 | **正文**（`expert/types.ts`：配置是数据不是代码） | 工具面（`expert/roster.ts`：能在数据里写下自己的工具面，等于白名单不存在） |
 * | 谁用它 | `subagent_start` 按名派 | 召唤 |
 *
 * 召唤要的正是前者没有的那样东西，所以它只认包。`SummonRef.id` 因此是**包 id**
 * （＝目录名＝清单里的 `name`）——它同时是自带技能的命名空间前缀，取别的会让
 * 「自带技能跟着主人走」恒空转，**而恒空转不报错**（tasks.md 已知口子 ①）。
 *
 * ## 第三种：`<ws>/agents/*.json` 那份自建档案，现在也在目录上
 *
 * `topos-agent-identity`：用户在「Agent」页上自己建的那些**有正文**（`instructions`
 * 就是），所以上面那张表把它排除在外的理由对它不成立——它与随仓那一位"本质上就是
 * 同一个概念"，此前却连目录都进不去。它进的是同一批栏位（`agentProfileListingOf`），
 * 身份三格照 `displayOf` 走同一条回退。**被排除的仍然是 `<ws>/experts/*.json`**：
 * 那种卡今天仍然没有正文。
 *
 * **召唤那一半在 `run-wiring-team.ts` 的 `summonOf`**：它包里查不到时改去 `agents/`
 * 查自建档案，按 `AgentDefinition` 五格拼出 `persona`。**同名时包赢**，与这里
 * `summonableExperts` 的排序同一条裁决——不一致的现象是「卡片上写着包里那一位、
 * 开口说话的却是自建那一位」。
 *
 * ## 专家团有两半，而它们今天还不认识对方
 *
 * `topos-expert-market` 已知口子 ⑭：同一个团队在本仓有两份并行表示——
 * `TEAM.md` 那一份有团章、黑板与编排权闸门但成员没有正文；专家包那一份有主理人与
 * 成员的正文但没有团章。**本模块两边都列、两边都召唤得动**，各自给出各自那一半：
 *
 *  - 包里的团 → 主理人正文替换 `persona`；
 *  - `TEAM.md` 的团 → 团章那一节 + 黑板 + 编排权（一个字节都没变）。
 *
 * 合并它们不是这一刀该做的事（那要么让 `TEAM.md` 的成员指得到包里的正文，要么让包
 * 也带团章），但**分不清哪一半用户是看得出来的**：清单里那一条 `source` 就是为此。
 */
import path from 'node:path';

import {
  type ExpertPackageManifest,
  type LoadedExpertPackage,
  type WorkspaceContext,
} from '@topos/core';
import type { SummonKind, SummonRef } from '@topos/core/protocol';
import type { MemberExecutionRuntime } from '@topos/core/protocol';
import { materializeExpertPackageProjection } from '@topos/plugin-runtime';
import {
  teamDisplayOf,
  teamFromExpertPackage,
  type AgentProfile,
  type TeamConfig,
} from '@topos/plugin-team';
import { createNodeAgentProfileSource, createNodeTeamSource } from '@topos/plugin-team/node';

import { capabilityBlocksOf, capabilityEnabledSet } from './host-capabilities.js';
import { readDisabledCapabilities } from './capability-state.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { kernelExpertPackagesOf } from './kernel-plugins.js';
import { readSessionSummon, writeSessionSummon } from './session-team.js';
import { recordSummon } from './summon-log.js';
import { syncSummonBinding } from './summon-external-runtime.js';
import { teamSourceOf } from './team-source.js';
import { isManagedDirectory } from './asset-remove-rpc.js';

const localSummonTransitions = new WeakMap<object, Map<string, Promise<void>>>();

/**
 * 名单上的一行（含主理人）。
 *
 * `role` 与 `TeamRole` **刻意是同一套词**（`leader` / `member`）：同一件事在协议面上
 * 换一个拼法，界面就要为两个来源各写一次判定，而两次必然漂移。
 */
export interface SummonMemberListing {
  /** agent 名 / 成员名。**派子代理与编排权认的是它**，不是下面那两个给人看的字。 */
  readonly id: string;
  /** 真正交给提及解析与成员执行体的专家标识；可与中文成员位置名不同。 */
  readonly expert: string;
  /** 人名。缺省回退到职业。 */
  readonly displayName: string;
  /** 职业。缺省回退到 `id`。 */
  readonly profession: string;
  readonly role: 'leader' | 'member';
  /**
   * 这一位的头像，**相对包根**（`avatars/<agent 名>.png`）。取字节走 `summon.avatar`。
   *
   * 与包级那一栏同一条纪律，理由写在 `SummonListing.avatar` 上：**这里出的是路径不是
   * 字节**。缺席即没有，界面退到兜底图标。`TEAM.md` 那一路恒缺席——它没有包根。
   */
  readonly avatar?: string;
  /** 这位成员按当前 Agent 档案配置的运行环境；仅供选择前辨认，不替代启动事件事实。 */
  readonly execution?: MemberExecutionRuntime;
}

/** 一条可召唤项。**界面拿它画卡片**，因此每一栏都得是今天真取得到的东西。 */
export interface SummonListing {
  /** 插件可投影自己的客户端字段；宿主只负责转交，不解释其语义。 */
  readonly [field: string]: unknown;
  readonly kind: SummonKind;
  /** 包 id / 团队名。召唤时原样回传。 */
  readonly id: string;
  /** 被召唤之后说话的那一位。包那一路是主 agent 名，`TEAM.md` 那一路是团长的专家名。 */
  readonly lead: string;
  /**
   * **模型面**那一句：写清边界与失败形态（「只读，不改动任何文件」这句必须在）。
   *
   * **与 `displayDescription` 分开两栏，不许合并**（D1）。两者的写法要求相反，
   * 合成一份的结果是两边都不称职，而合成之后没有任何一处会报错。
   */
  readonly description?: string;
  /**
   * 人名（「像素君」）。**没写就缺席，本层不替它回退。**
   *
   * 这一栏与 `profession` 是**身份**，而身份那两栏的回退归界面：卡片上职业是大字、
   * 人名是小字，人名回退到职业的结果是一大一小两行同样的字，而用户读不出那是
   * 「今天还没有人名」（`topos-app/src/summon-catalog.ts` 已经为这一条写下判定）。
   * 本层再回退一次，那条判定就永远等不到它要的那个信号。
   */
  readonly displayName?: string;
  /** 职业（「UI设计师」）。同上，**没写就缺席**。 */
  readonly profession?: string;
  /**
   * **用户面**那一句，卡片上摆的就是它。
   *
   * **缺省逐字回退到 `description`**（D1），且回退**无痕**——不是"（未提供简介）"：
   * 那句话把一次正常的降级演成了一处缺陷。两栏都没有时这一栏缺席，界面据此不画。
   *
   * 回退在本层而不在界面，与上面那两栏**刻意相反**，界线是"这一栏要不要说得出
   * 「没写」"：**内容**那一栏永远要有话说（卡片上一片空白比一句长话糟得多），
   * **身份**那两栏必须说得出没写。
   */
  readonly displayDescription?: string;
  /** 擅长领域，卡片上摆三个。**空表即没有**，不必再判 `undefined`。 */
  readonly tags: readonly string[];
  /** 「试试这样问我」：点一下就填进输入框并召唤的那几句。 */
  readonly quickPrompts: readonly string[];
  /**
   * 归类。**原样透传，本层不认识任何一个具体分类**——页签由界面对这一栏 `groupBy`
   * 得出（D5：分类从数据派生，不许写死一张表）。缺席即"没分类"，落界面那个兜底档。
   */
  readonly category?: string;
  /**
   * 名单，**主理人在第一位**。单专家包是空表：一位专家没有成员。
   *
   * 此前这一栏是 `string[]`（agent 标识），摆进详情弹窗就是一列
   * `requirement-analyst` 这样的英文标识——而清单里明明写着「析客 / 需求分析师」。
   */
  readonly members: readonly SummonMemberListing[];
  /**
   * 这一条从哪来。`team-md` 的团有团章与黑板、成员没有正文；`package` 的团反过来。
   * 界面说不出这个差别的话，用户会问"为什么这个团没有黑板"。
   */
  readonly source: 'package' | 'team-md';
  /**
   * 这个包的头像，**相对包根**（`avatars/expert.png` / `avatars/team.png`）。
   *
   * ## 为什么是路径，不是字节
   *
   * 这一栏进的是 `summon.list`——目录页、`/` 清单、`+` 菜单每次露面都调它。实测盘上
   * 41 张头像共 **10 MB**，base64 之后约 13 MB；随清单一起发就是每开一次选择器
   * 推十几兆过 WebSocket，而绝大多数卡片当时根本没进视口。
   *
   * 所以这一栏只回答「有没有、叫什么」，字节由 `summon.avatar` **按需单取**，
   * 界面自己缓存。缺席即没有——**不许在任何一层猜一条约定路径**：猜出来的
   * `avatars/expert.png` 在没有那个文件的包上是一张永远加载不出来的图，
   * 而「没写头像」与「写了但文件丢了」从此分不开。
   *
   * `TEAM.md` 那一路恒缺席：它没有包根，也就没有可以相对的东西。
   */
  readonly avatar?: string;
  /**
   * **这一条住在哪个工作区**——也就是「用户自己建的那一批」（`topos-agent-identity`）。
   * 缺席＝随仓 / 随插件来的包。
   *
   * ## 为什么头像的来源用这一格表达，而不是另立一个布尔、也不是扩 `source`
   *
   * 界面必须分得清头像该怎么取：`summon.avatar` 的分叉判据是**给没给 `id`**
   * （D3，理由写在 `summon-rpc.ts` 那一段上）——给 `id` 走包根，给 `workspaceId`
   * 走工作区目录。所以界面不只要知道"这是工作区来的"，还要知道**是哪个工作区**，
   * 一个布尔递不出后半句，而"就用当前选中的那个"在多工作区下是一次静默的取错图。
   *
   * 而「这张卡是不是自建的」与「`avatar` 那条相对路径的根在哪儿」**是同一个事实**
   * （自建的那些整份都住在 `<工作区>/agents/` 下，头像是 `agents/avatars/<id>.<ext>`），
   * 同一个事实只该有一格回答——两格必然漂移，而漂移的现象是卡上画着字母头像、
   * 盘上那张图好好地躺着。
   *
   * **没有扩 `source` 那个联合**，虽然那是更顺手的地方：`@topos/ui` 的
   * `TeamCatalogEntry.source` 今天写死 `'package' | 'team-md'`，而
   * `WorkspaceRoutes.tsx` 把一个 `(team: TeamCatalogEntry) => …` 递给收 `SummonCard`
   * 的形参——加第三个值当场把那一处判死（实测过，逐字报的是
   * `Type 'SummonCard' is not assignable to type 'TeamCatalogEntry'`）。
   * 那两个文件不在本轮的改动面上，所以自建那一路的 `source` 仍是 `'package'`：
   * 那一栏的两个值问的本来就是"团的哪一半表示"，而自建 Agent 不是团。
   */
  readonly workspaceId?: string;
  /** 只有用户工作区资产与第三方插件资产可删除。 */
  readonly removable?: true;
  /** 包资产删除的是整个提供方插件；它可能与专家包 id 不同。 */
  readonly providerId?: string;
}

export interface SummonCatalog {
  readonly experts: readonly SummonListing[];
  readonly teams: readonly SummonListing[];
}

/** 包声明的类型 → 召唤时的类型。**一一对应，不许猜**。 */
function kindOf(manifest: LoadedExpertPackage['manifest']): SummonKind {
  return manifest.kind === 'team' ? 'team' : 'expert';
}

/**
 * 展示面的**输入**：清单与 `TeamConfig` 各自能给出的那几栏（两者的字段名恰好同名，
 * 这不是巧合——`teamFromExpertPackage` 就是把清单那几栏原样落到 `TeamConfig` 上的）。
 *
 * 做成一个中间形状而不是两条各写一遍，是因为那条回退本身就是裁决（D1）：写两遍
 * 必然漂移，而漂移的现象只是"同一句话在专家卡上和团队卡上不一样"，没有一处会报错。
 */
interface DisplaySource {
  readonly description?: string | undefined;
  readonly displayName?: string | undefined;
  readonly profession?: string | undefined;
  readonly displayDescription?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly quickPrompts?: readonly string[] | undefined;
  readonly category?: string | undefined;
}

type SummonDisplay = Pick<
  SummonListing,
  | 'category'
  | 'description'
  | 'displayDescription'
  | 'displayName'
  | 'profession'
  | 'quickPrompts'
  | 'tags'
>;

function listedExecutionOf(
  role: SummonMemberListing['role'],
  expert: string,
  configured: ReadonlyMap<string, MemberExecutionRuntime>,
  included: boolean,
): MemberExecutionRuntime | undefined {
  if (!included) {
    return undefined;
  }
  return role === 'leader' ? { kind: 'topos' } : configured.get(expert);
}

/**
 * **只回退一条**：`displayDescription` → `description`（D1 的核心裁决）。两栏仍然
 * 分开报，合并的话模型面那句「只读，不改动任何文件」会原样印在卡片上。
 *
 * `displayName` / `profession` **原样透传、没写就缺席**，理由写在 `SummonListing`
 * 那两栏上（界面要据"没写"这个信号决定摆不摆那一行）。
 *
 * `tags` / `quickPrompts` **恒是表**（可能为空），`category` 缺席即缺席——
 * 空串会被下游当成"有一个叫空的分类"，而那会多出一个页签。
 */
function displayOf(source: DisplaySource): SummonDisplay {
  const displayDescription = source.displayDescription ?? source.description;
  return {
    tags: Object.freeze([...(source.tags ?? [])]),
    quickPrompts: Object.freeze([...(source.quickPrompts ?? [])]),
    ...(source.description === undefined ? {} : { description: source.description }),
    ...(displayDescription === undefined ? {} : { displayDescription }),
    ...(source.displayName === undefined ? {} : { displayName: source.displayName }),
    ...(source.profession === undefined ? {} : { profession: source.profession }),
    ...(source.category === undefined ? {} : { category: source.category }),
  };
}

/**
 * 名单，**主理人在第一位**。
 *
 * 走 `teamDisplayOf` 而不是在这里另拼一份：那一份是「团里这一位叫什么」的唯一回退链
 * （`plugin-team/display.ts`），而 `from-package.ts` 的 `memberOf` 已经为同一条理由
 * 刻意不填回退。递 `null` 进来即空表——单专家包没有成员，读不出来的 `TEAM.md` 也没有。
 */
function membersOf(
  config: TeamConfig | null,
  people?: ExpertPackageManifest['people'],
  executionByExpert: ReadonlyMap<string, MemberExecutionRuntime> = new Map(),
  includeConfiguredExecution = false,
): readonly SummonMemberListing[] {
  if (config === null) {
    return Object.freeze([]);
  }
  return Object.freeze(
    teamDisplayOf(config).members.map((row) => {
      /*
       * **头像从清单的 `people` 取，不从 `TeamConfig` 走。**
       *
       * `TeamConfig` 是**模型面**的东西（团章、成员表、谁可写），一张给人看的图
       * 没有理由进那份配置——塞进去之后，「这个团派得动谁」这份唯一真相里会多出一栏
       * 谁都不该读的东西，而 `TEAM.md` 那一路根本表达不出它。
       */
      const avatar = people?.get(row.name)?.avatar;
      const execution = listedExecutionOf(
        row.role,
        row.expert,
        executionByExpert,
        includeConfiguredExecution,
      );
      return Object.freeze({
        id: row.name,
        expert: row.expert,
        displayName: row.displayName,
        profession: row.profession,
        role: row.role,
        ...(avatar === undefined ? {} : { avatar }),
        ...(execution === undefined ? {} : { execution }),
      });
    }),
  );
}

function configuredExecutionOf(profile: AgentProfile): MemberExecutionRuntime {
  if (profile.runtime.kind === 'topos') {
    return { kind: 'topos' };
  }
  return profile.runtime.kind === 'local-cli'
    ? { kind: 'local-cli', provider: profile.runtime.provider }
    : { kind: 'a2a' };
}

/**
 * 这个工作区里自建的那些 Agent 档案。
 *
 * **读不动的那些当它不在**：一份旧名档案不许让整个召唤目录取不出来
 * （`listProfiles` 自己就是这条语义，`agent-profile-source.ts` 上写着为什么只有扫目录
 * 这一条放宽）。这一句抽出来是因为现在有两处要它：名单上那一列"谁在跑"，
 * 与目录里自建 Agent 自己那几张卡。
 */
function workspaceAgentProfiles(workspace: WorkspaceContext): Promise<readonly AgentProfile[]> {
  return createNodeAgentProfileSource({
    dir: path.join(workspace.scope.paths.dir, 'agents'),
  }).listProfiles();
}

function executionByExpertOf(
  profiles: readonly AgentProfile[],
): ReadonlyMap<string, MemberExecutionRuntime> {
  const byExpert = new Map<string, MemberExecutionRuntime>();
  // 与 `work-runtime.ts` 同序：没有同名档案时，取排序后第一份匹配专家的档案。
  for (const profile of profiles) {
    if (!byExpert.has(profile.expert)) {
      byExpert.set(profile.expert, configuredExecutionOf(profile));
    }
  }
  // 同名档案永远优先；实际执行端也是先 `load(member.expert)` 再遍历匹配。
  for (const profile of profiles) {
    byExpert.set(profile.id, configuredExecutionOf(profile));
  }
  return byExpert;
}

/**
 * 一个包里的团队配置，**只为拿那份名单**。不是团队、或一个成员都没有的返回 `null`。
 *
 * 那两道判定不是形式：`teamFromExpertPackage` 对这两种输入都当场抛，而这里抛出去的
 * 后果是**整份目录一条都列不出来**——一个作者写坏的第三方包会让本机全部专家消失，
 * 而这与「坏一个不让其余从列表上消失」正相反。
 */
function packageTeamOf(pkg: LoadedExpertPackage): TeamConfig | null {
  const { manifest, roster } = pkg;
  if (manifest.kind !== 'team' || roster.members.length === 0) {
    return null;
  }
  return teamFromExpertPackage(roster);
}

async function listingOf(host: ToposHost, pkg: LoadedExpertPackage): Promise<SummonListing> {
  const { manifest, roster } = pkg;
  const removable = isManagedDirectory(host.process.layout.pluginsDir, pkg.root);
  const base: SummonListing = {
    kind: kindOf(manifest),
    id: manifest.id,
    lead: roster.lead.name,
    ...displayOf({
      /*
       * **清单那句在前，主理人那句兜底**——与 `teamFromExpertPackage` 逐字同一条
       * 回退（那里写着"只此一处"）。清单的 `description` 是可选的：一份没写它的
       * 第三方包不该整个装不进来，而主理人那份由 `parseAgentDefinition` 保证非空，
       * 因此这条回退永远落得到地。
       */
      description: manifest.description ?? roster.lead.description,
      displayName: manifest.displayName,
      profession: manifest.profession,
      displayDescription: manifest.displayDescription,
      tags: manifest.tags,
      quickPrompts: manifest.quickPrompts,
      category: manifest.category,
    }),
    members: membersOf(packageTeamOf(pkg), manifest.people),
    source: 'package',
    ...(manifest.avatar === undefined ? {} : { avatar: manifest.avatar }),
    ...(removable ? { removable: true as const, providerId: pkg.pluginId } : {}),
  };
  return materializeExpertPackageProjection(
    host.pluginContributions,
    pkg,
    base,
  ) as Promise<SummonListing>;
}

/**
 * 工作区那一路的团队（含包自带的三个 `TEAM.md`）。
 *
 * **解析不过的仍然列出来**，只是少一句描述与成员名单：界面得看得见那份坏的才改得动
 * 它（与 `team.read` 同一条裁决）。整条剔掉的现象是"我写的团队不见了"。
 */
async function teamMdListings(workspace: WorkspaceContext): Promise<readonly SummonListing[]> {
  const teams = teamSourceOf(workspace);
  const workspaceTeams = createNodeTeamSource({ dir: workspace.scope.paths.teams });
  const removable = new Set(await workspaceTeams.list());
  const names = await teams.list();
  const executionByExpert = executionByExpertOf(await workspaceAgentProfiles(workspace));
  return Promise.all(
    names.map(async (name): Promise<SummonListing> => {
      /*
       * **解析搬进来源了**（`TeamSource.load` 现在吐 `TeamConfig`）。`catch` 留着，
       * 理由一个字没变：读不出来的仍然列出来，只是少一句描述与成员名单——
       * 界面得看得见那份坏的才改得动它。整条剔掉的现象是"我写的团队不见了"。
       */
      const config = await teams.load(name).catch(() => null);
      return {
        kind: 'team',
        id: name,
        lead: config?.leader ?? '',
        ...displayOf({
          description: config?.description,
          displayName: config?.displayName,
          /*
           * **`TEAM.md` 那一路仍然没有「职业」这一栏**，于是它缺席。这是一次明确的
           * 降级，不是缺陷：给 `TeamConfig` 补一栏它今天表达不出来的东西，才会让
           * "这个团的职业写在哪"有两个答案。
           *
           * **「试试这样问我」现在这一路给得出**（`TEAM.md` frontmatter 的
           * `quickPrompts`，与 `tags` 同形）：它是团队作者自己写的引导语，
           * 没写就是空表，与包那一路走同一个 `displayOf`。
           */
          displayDescription: config?.displayDescription,
          tags: config?.tags,
          quickPrompts: config?.quickPrompts,
          category: config?.category,
        }),
        members: membersOf(config, undefined, executionByExpert, true),
        source: 'team-md',
        ...(removable.has(name) ? { removable: true as const } : {}),
      };
    }),
  );
}

/**
 * 一份自建 Agent 档案 → 目录里的一张卡。
 *
 * ## 为什么它与包那一路进同一批栏位
 *
 * 用户的原话是「本质上就是原来的专家概念」（`topos-agent-identity` 的提案）。自建
 * 那一侧此前在目录里一格身份数据都没有，于是同一张目录上随仓的有脸、有擅长领域、
 * 有开场白，自己建的只有一个字母块——**而这个区别对用户没有任何意义**。
 * 因此这里不另造一批平行的栏，走的是 `displayOf` 那一份（连回退都同一条）。
 *
 * **`lead` 取的是 `expert` 不是 `id`**：这一栏的语义是"被召唤之后说话的那一位的
 * agent 名"，而自建 Agent 派出去时用的正是 `profile.expert`
 * （`work-runtime.ts` / `run-wiring-team.ts` 两处查档案都按它）。取成 `id` 的后果
 * 不是报错，是 `avatarsByAgentOf` 那张「agent 名 → 头像」的表对不上号——
 * 转录里那几条子代理行于是永远画兜底图标。
 *
 * **`members` 恒是空表**：一位自建 Agent 没有成员。
 *
 * **不给 `removable`**：删自建 Agent 走的是「Agent」页上那条 `agent.remove`
 * （它还要连带清掉那份专家资产、并挡住仍被小队引用的那些）。在这里标成可删，
 * `summon.remove` 会拿 `source === 'package'` 那一支去卸一个并不存在的插件。
 */
function agentProfileListingOf(workspace: WorkspaceContext, profile: AgentProfile): SummonListing {
  return {
    kind: 'expert',
    id: profile.id,
    lead: profile.expert,
    ...displayOf({
      description: profile.description,
      displayName: profile.displayName,
      tags: profile.tags,
      quickPrompts: profile.quickPrompts,
    }),
    members: Object.freeze([]),
    source: 'package',
    workspaceId: workspace.workspaceId,
    /*
     * **档案里那条路径相对的是档案目录**（`avatars/<id>.<ext>`，见 `AgentProfile.avatar`），
     * 而这一栏相对的是工作区目录——差的正是 `agents/` 这一层。补在这里而不是让界面
     * 去拼：拼的那一侧手里没有"档案住在哪个子目录"这个事实，猜出来的路径取不到图时
     * 与"没设头像"在屏幕上完全同形。
     */
    ...(profile.avatar === undefined ? {} : { avatar: `agents/${profile.avatar}` }),
  };
}

/**
 * 召唤得动的**专家**：随仓 / 随插件的包，加上这个工作区里自建的那些。不碰团队目录。
 *
 * 分成两问不是为了省一次 `readdir`：`assertSummonable` 校验一位专家时去扫团队目录，
 * 会让「工作区里有一份写坏的 `TEAM.md`」变成「召唤不了任何专家」——两件毫无关系的
 * 事被绑在一起，而报错信息只会说后者。
 *
 * **同一个 id 只出现一次，包那一份赢**，与专家团那一路逐字同一条：同名的两张卡
 * 召唤出来是同一个引用（`summon.select` 认的就是 id），用户没有任何办法判断该点哪张。
 */
export async function summonableExperts(
  host: ToposHost,
  workspace: WorkspaceContext,
): Promise<readonly SummonListing[]> {
  const [packages, profiles] = await Promise.all([
    kernelExpertPackagesOf(host),
    workspaceAgentProfiles(workspace),
  ]);
  const fromPackages = (await Promise.all(packages.map((one) => listingOf(host, one)))).filter(
    (one) => one.kind === 'expert',
  );
  const covered = new Set(fromPackages.map((one) => one.id));
  return Object.freeze([
    ...fromPackages,
    ...profiles
      .filter((one) => !covered.has(one.id))
      .map((one) => agentProfileListingOf(workspace, one)),
  ]);
}

/** 召唤得动的**专家团**：包里的那种在前，`TEAM.md` 那种在后。 */
export async function summonableTeams(
  host: ToposHost,
  workspace: WorkspaceContext,
): Promise<readonly SummonListing[]> {
  const packages = await kernelExpertPackagesOf(host);
  const packageTeams = (await Promise.all(packages.map((one) => listingOf(host, one)))).filter(
    (one) => one.kind === 'team',
  );
  /*
   * **同一个 id 只出现一次，包那一份赢。**
   *
   * 不排的结果是同一个团在目录页上出现两张卡，而两张卡召唤出来的是同一个东西——
   * 用户没有任何办法判断该点哪一张。包那一份赢，因为它是有正文的那一半；
   * `TEAM.md` 那一份的团章仍然经 `teamSourceOf` 装上（`run-wiring.ts` 的
   * `teamRuntimeOf`），不会因为这次排重丢掉。
   */
  const covered = new Set(packageTeams.map((one) => one.id));
  const fromTeamMd = (await teamMdListings(workspace)).filter((one) => !covered.has(one.id));
  return Object.freeze([...packageTeams, ...fromTeamMd]);
}

/**
 * 这台机器上召唤得动的全部。
 *
 * **两栏分开报，不合成一份**：D5 那两个页签（专家 / 专家团）本来就是两种东西，
 * 合成一份之后界面要自己按 `kind` 再分一次，而那是第二处判定。
 */
export async function listSummonable(
  host: ToposHost,
  workspace: WorkspaceContext,
): Promise<SummonCatalog> {
  const [experts, teams] = await Promise.all([
    summonableExperts(host, workspace),
    summonableTeams(host, workspace),
  ]);
  return Object.freeze({ experts, teams });
}

/**
 * 这个引用指到的那个包。**`kind` 必须与包自己的声明一致**。
 *
 * 不比对 `kind` 的话，`{ kind: 'expert', id: 'product-strategy-team' }` 会召唤出一个
 * 团的主理人，而界面上它挂在「专家」那一栏——「它是一位专家还是一个团」于是有了
 * 两个答案，而清单解析器早就为同一件事拒过一次（`agentName` 与 `teamInfo.leadAgent`
 * 不是同一个人时当场抛）。
 *
 * **纯函数**：`run-wiring.ts` 手边已经有那批包，不该为一次比对再问一遍。
 */
export function summonedPackageOf(
  packages: readonly LoadedExpertPackage[],
  ref: SummonRef | undefined,
): LoadedExpertPackage | undefined {
  if (ref === undefined) {
    return undefined;
  }
  return packages.find((one) => one.manifest.id === ref.id && kindOf(one.manifest) === ref.kind);
}

/**
 * 召唤之前先确认这个人在。**当场拒，并列出可选项。**
 *
 * 静默退回"不带"的现象是：界面上挂着那枚芯片，而模型收到的是宿主的人格与一份
 * 没有他那几个技能的目录——一个字都不报错。`team.select` 为同一件事拒过一次
 * （`TEAM_NOT_FOUND`），这里照抄那条裁决。
 */
/**
 * **一个专家团要用到的能力块。**
 *
 * 只列 `team`：`work` 由 `CAPABILITY_BLOCKS.requires` 的级联带出来（关掉 `work`
 * 会把 `team` 一起关掉），把两个都写在这里等于把那条级联抄了第二遍，而抄本会漂移。
 *
 * **专家（单人）不在此列**：他不派活，关着这几块照样说得上话——那是一次正常的
 * 降级，拦下来只会把一个能用的东西拦掉。
 */
const TEAM_NEEDS = 'team';

/**
 * **派活的能力块关着时，专家团不许被召唤下去。**
 *
 * 实测的失败形态（`summon-capability.test.ts` 头注释里有复现步骤）：`work` 关掉 →
 * 级联把 `team` 也关掉 → `teamRuntimeOf` 返回 `undefined`，**而主理人正文照样进
 * 系统提示词**。模型于是读到一份写着"这份研究由成员瑞思做"的团章，手里却没有
 * `work_create` / `subagent_start`，只能在正文里道歉。整条路上一个字都不响。
 *
 * 拒在这里而不是让它跑完：用户此刻正在做「召唤」这个动作，错误落在动作上才可行动。
 */
export async function assertSummonCapable(
  host: ToposHost,
  /** **收得下 `undefined`**：没召唤是常态，这条闸只对专家团说话。 */
  ref: SummonRef | undefined,
): Promise<void> {
  if (ref?.kind !== 'team') {
    return;
  }
  const enabled = capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled: await readDisabledCapabilities(host.process.docs),
  });
  if (enabled.has(TEAM_NEEDS)) {
    return;
  }
  /*
   * **三段式，且一个内部标识都不出现**（`rules/user-facing-copy.md`）。
   *
   * 这条消息的第一版是反例本身，规则文件里逐字引着它：口语（"派活"/"干活"）、
   * 内部标识（`team`/`work`）、以及一个用户对不上号的页面名。
   *
   * **第三段的位置逐级写全，且每一级都是屏幕上真有的那个词。** 从前它写的是
   * 「「插件」页的能力列表」——界面上没有"能力列表"这四个字。顶层导航那一格与
   * 它下面的页签**同名**（都叫「插件」），所以缩写成「插件 → 能力」会让用户在
   * 页签栏里找一个不存在的「能力」页签；两级各说一遍才指得到。「能力」是
   * `CapabilityPane` 的组头（有用例守着它非空）。
   */
  throw new HostError(
    'SUMMON_NEEDS_CAPABILITY',
    'Agent 小队需要「团队」与「工作项」两项能力才能协同工作，当前「团队」未启用。' +
      '未启用时召唤只会得到主理人一人独立完成全部工作。' +
      '请打开「插件」页的「插件」页签，在「能力」一组中启用「团队」后重试。',
  );
}

export async function assertSummonable(
  host: ToposHost,
  workspace: WorkspaceContext,
  ref: SummonRef,
): Promise<void> {
  const bucket =
    ref.kind === 'expert'
      ? await summonableExperts(host, workspace)
      : await summonableTeams(host, workspace);
  if (bucket.some((one) => one.id === ref.id)) {
    return;
  }
  const available = bucket.map((one) => one.id);
  const what = ref.kind === 'expert' ? 'Agent' : 'Agent 小队';
  /*
   * 三段式（`rules/user-facing-copy.md`）：没有这个 → 为什么 → 下一步。
   * 第三段两种情形指向不同的位置，因为用户此刻该做的事本来就不同：一个都没装的
   * 要去装，装了但名字不对的要从现有的里面挑。
   *
   * **不许承诺「在『插件』页安装」**：界面上没有这个动作。技能有「安装技能」那个
   * 按钮，专家没有——专家包只能随内核级插件进来（`<数据根>/plugins/`，再在插件页
   * 上批准），或者是随安装包发布的那批。写一个点不到的按钮，用户会照着找一遍。
   */
  throw new HostError(
    'SUMMON_NOT_FOUND',
    `未找到名为 ${ref.id} 的${what}。${
      available.length === 0
        ? `本机尚未安装任何${what}。${what}随插件一同提供：请将提供它的插件放入数据根目录下的 ` +
          `plugins 文件夹，然后在「插件 → 插件」中批准它；批准后它会出现在「插件 → ${what}」中。`
        : `当前可用的${what}为：${available.join(' / ')}，请从中选择后重试。`
    }`,
  );
}

/**
 * 落一次召唤：**先留痕、再落状态、最后把这条会话接到该接的运行时上**
 * （前两步的顺序理由在 `summon-log.ts`）。
 *
 * 存在性与能力校验必须在转换锁内重做。只在 RPC 入口校验会留下一个窗口：档案通过
 * 校验后被并发移除，转换随后仍把一条悬空引用写进会话。所有控制面写入统一从这里走，
 * 因而这里是唯一不会漏调用点的判定位置。
 *
 * ## 第三步为什么落在这里，而不是各调用点上
 *
 * 召唤一位外部运行方式的自建 Agent 要把会话**绑**到那个运行时上，取消召唤（或改选
 * 小队、改选一位内置运行方式的）要**解绑**（`summon-external-runtime.ts`）。写入点有
 * 四个（`summon.select` / `summon.clear` / `team.select` / 连接器那条
 * `selectSessionSummon`），漏掉任何一个的现象都是"换了人之后每一句仍旧发给上一位"，
 * 而它一个字都不报错。落在这一步上，四个点自动都覆盖到。
 */
export async function applySummon(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
  summoned: SummonRef | undefined,
): Promise<void> {
  const key = path.posix.join('summon-transitions', workspace.workspaceId, `${sessionId}.json`);
  const transition = async () => {
    const previous = await readSessionSummon(workspace, sessionId, host.env);
    if (summoned !== undefined) {
      await assertSummonable(host, workspace, summoned);
      await assertSummonCapable(host, summoned);
    }
    await syncSummonBinding(host, workspace, sessionId, summoned, async (binding) => {
      await writeSessionSummon(workspace, sessionId, summoned);
      try {
        await recordSummon(workspace, sessionId, summoned, binding);
      } catch (cause) {
        await writeSessionSummon(workspace, sessionId, previous);
        throw cause;
      }
    });
  };
  const exclusive = workspace.process.docs.runExclusive;
  if (exclusive !== undefined) {
    await exclusive.call(workspace.process.docs, key, transition);
    return;
  }
  await runLocalSummonTransition(workspace.process.docs, key, transition);
}

async function runLocalSummonTransition(
  owner: object,
  key: string,
  transition: () => Promise<void>,
): Promise<void> {
  let pending = localSummonTransitions.get(owner);
  if (pending === undefined) {
    pending = new Map();
    localSummonTransitions.set(owner, pending);
  }
  const previous = pending.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(transition);
  pending.set(key, current);
  try {
    await current;
  } finally {
    if (pending.get(key) === current) {
      pending.delete(key);
    }
  }
}

/**
 * 装配里**召唤与团队**那一支：这次会话召唤了谁、带着哪个团队、名单上那一列「谁在跑」。
 *
 * 从 `run-wiring.ts` 分出来是行数逼出来的（那份文件顶到了 `max-lines` 的 500 行有效
 * 代码上限），但这一支本来就自成一件事：它只回答"这一轮跟谁一起干"，一个字节的模型、
 * 传输、沙箱都不碰。
 */
import path from 'node:path';

import type { AgentDefinition, ExpertSource, LoadedExpertPackage } from '@topos/core';
// **召唤引用只认协议层那一份**（`session-team.test.ts` 的源码审计守着这条）。
import type { SummonRef } from '@topos/core/protocol';
import {
  assertTeamMembersExist,
  type AgentProfile,
  type MemberRuntimeLabels,
  type TeamConfig,
  type TeamRuntimeConfig,
} from '@topos/plugin-team';
import { createNodeAgentProfileSource } from '@topos/plugin-team/node';

import { definedEnvironment, memberDelegateFor, memberRuntimeLabelOf } from './agent-delegate.js';
import { HostError } from './errors.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import type { WiringInput } from './run-wiring-types.js';
import { readSessionSummon } from './session-team.js';
import { summonedPackageOf } from './summon.js';
import {
  externalRuntimeProfileOf,
  runtimeNotRoutedCopy,
  summonRuntimeMessage,
} from './summon-external-runtime.js';
import { teamNotFoundMessage, teamSourceOf } from './team-source.js';

/** 这次会话召唤了谁，以及它带来的人格。 */
export interface SummonFacts {
  readonly ref: SummonRef | undefined;
  readonly persona: AgentDefinition | undefined;
}

/** 自建 Agent 档案住的地方。**与 `summon.ts` 的目录那一侧同一条路径**。 */
function profileDirOf(workspace: WiringInput['workspace']): string {
  return path.join(workspace.scope.paths.dir, 'agents');
}

/**
 * 一份自建 Agent 档案 → **这一段对话的人格**。
 *
 * `AgentDefinition` 只有五格，逐格的对应关系是：
 *
 * - `source` ← 那份档案的路径。它整份进 `system.prompt` 事件的 `sections`，
 *   「这一句人格是谁说的」靠它归因；填一个假名会让排障时找不到出处。
 * - `name` ← **`expert` 而不是 `id`**。这一栏的语义是"被召唤之后说话的那一位的
 *   agent 名"，而自建 Agent 派出去时用的正是 `profile.expert`——目录那一侧的 `lead`
 *   （`summon.ts` 的 `agentProfileListingOf`）取的也是它。两处取得不一样不会报错，
 *   只会让「agent 名 → 头像」那张表对不上号。
 * - `description` / `tools` ← 档案上的同名两格（前者是**模型面**那句，不是卡片上那句）。
 * - `body` ← `instructions`。**这就是它的系统提示词**，`parseAgentProfile` 保证它非空。
 *
 * **外部运行方式（本机命令行 / 远程服务）的档案走不到这里。** `topos-agent-identity`
 * 的 D10 原本让它也照拼人格，代价是"只有 `instructions` 当人格用、运行方式本身不生效"
 * ——那条裁决已被推翻（`summon-external-runtime.ts` 的文件头写着为什么）。它现在在
 * 召唤那一刻就绑到那个运行时上，每一句都由 `routeExternalInput` 接管；走到本函数
 * 只说明**没绑上**，那时抛错，不拼一份会让主模型顶着它人设说话的人格。
 */
function personaOfProfile(dir: string, profile: AgentProfile): AgentDefinition {
  return {
    source: path.join(dir, `${profile.id}.json`),
    name: profile.expert,
    description: profile.description,
    tools: profile.tools,
    body: profile.instructions,
  };
}

/**
 * 这个引用指到的**自建 Agent**（`<工作区>/agents/<id>.json`）。
 *
 * 走 `listProfiles()` 而不是点名 `load(id)`：后者对一份写坏的档案**抛解析错**，
 * 于是用户会在这条路上撞见一句内部话术（"Agent 档案不是有效 JSON"），而它既说不出
 * 下一步、也盖不住"这一位已经被删了"这种更常见的情形。列读得动的那些、其余当它不在，
 * 失败因此统一落到下面那句三段式上——`memberRuntimesOf` 与 `summon.ts` 的目录那一侧
 * 用的都是这一条，三处同一种语义。
 */
async function summonedProfileOf(
  workspace: WiringInput['workspace'],
  id: string,
): Promise<AgentProfile | undefined> {
  const source = createNodeAgentProfileSource({ dir: profileDirOf(workspace) });
  return (await source.listProfiles()).find((one) => one.id === id);
}

/**
 * 「召唤的那一位不在了」这句话的**三段**（`rules/user-facing-copy.md` 的错误消息
 * 三段式：发生了什么 / 为什么 / 接下来做什么，缺一段就是不合格）。
 *
 * 分成三格而不是一整串，是为了让用例守得住"三段都在"这件事**本身**，而不必去断
 * 具体措辞——`topos/no-presentation-assertion` 明令禁止后者，且断文案的用例会把一次
 * 正常的措辞改进变成一片红。
 */
export interface SummonNotFoundCopy {
  readonly what: string;
  readonly why: string;
  readonly next: string;
}

/**
 * **为什么那一段必须把两边都说出来。**
 *
 * 从前这句话把所有失败都归给"提供它的插件被移除了"。自建 Agent 进了召唤目录之后，
 * 那句话对着一位从 `<工作区>/agents/` 下被删掉（或档案写坏了）的 Agent 是**错的**，
 * 而用户照它去装插件，永远解决不了。
 *
 * **下一步指向能救这条会话的那个动作。** 更早的一版写过「请在『专家』中改选一位」
 * ——顶层导航里没有叫「专家」的地方，而那一页上的召唤走的是 `onSummonTask`：它
 * **新建一条任务**，救不了用户手上这条已经坏掉的会话。真正能改这条会话的是输入框
 * `+` 里那一档（`ComposerPlus.tsx` 的「Agent」→ `SummonPicker.tsx` 的「取消召唤」，
 * 那个钮只在真带着一位时才摆，而这条会话正带着）。改选另一位同在那一层，因此一并说。
 */
export function summonNotFoundCopy(id: string): SummonNotFoundCopy {
  return {
    what: `本会话召唤的 Agent「${id}」当前不可用，因此无法继续。`,
    /*
     * **「档案」这个词不进这句话。** 界面上它只用在「模型档案」那一处，对 Agent
     * 从没出现过；在一句报错里第一次让用户见到一个新词，等于多解释一个概念而不多给
     * 一分可行动性。「配置已损坏」说的是同一件事，且它恰好覆盖读不动的那种档案。
     */
    why:
      '已安装的插件与当前工作区自建的 Agent 中都没有它：' +
      '它可能已被删除，也可能提供它的插件已被移除或它的配置已损坏。',
    next:
      '请在输入框的「+ → Agent」中点「取消召唤」，本会话即可继续；' +
      '也可以在同一处改选一位可用的 Agent。',
  };
}

export function summonNotFoundMessage(id: string): string {
  const copy = summonNotFoundCopy(id);
  return `${copy.what}${copy.why}${copy.next}`;
}

export async function summonOf(
  input: WiringInput,
  packages: readonly LoadedExpertPackage[],
): Promise<SummonFacts> {
  const ref = await readSessionSummon(input.workspace, input.sessionId, input.host.env);
  const found = summonedPackageOf(packages, ref);
  if (found !== undefined) {
    return { ref, persona: found.roster.lead };
  }
  if (ref?.kind !== 'expert') {
    return { ref, persona: undefined };
  }
  /*
   * **包查不到才问自建这一侧，于是同名时包赢。**
   *
   * 目录那一侧已经这么定了（`summon.ts` 的 `summonableExperts`：同一个 id 只出现
   * 一次，包那一份赢），两处必须同一个答案——不一致的现象是「卡片上写着包里那一位，
   * 开口说话的却是自建那一位」，而没有任何一处说得出为什么。
   */
  const profile = await summonedProfileOf(input.workspace, ref.id);
  if (profile === undefined) {
    throw new HostError('SUMMON_NOT_FOUND', summonNotFoundMessage(ref.id));
  }
  const external = externalRuntimeProfileOf(profile);
  if (external !== undefined) {
    /*
     * **不静默退回主模型**。这一路只有在会话没绑上外部运行时的时候才走得到
     * （绑上了 `routeExternalInput` 早就接管了），而此刻继续跑下去正是用户点名要
     * 推翻的那件事：屏幕上挂着那位 Agent 的芯片，活却由主对话的模型顶着它的人设干完，
     * 一个字都不报错。
     */
    throw new HostError(
      'SUMMON_RUNTIME_NOT_BOUND',
      summonRuntimeMessage(runtimeNotRoutedCopy(external)),
    );
  }
  return { ref, persona: personaOfProfile(profileDirOf(input.workspace), profile) };
}

/**
 * 这一轮带着哪个团队。
 *
 * **带着谁是会话级的**（`session-team.ts`）。环境变量退居初始值：它是进程级的，
 * 一台机器上跑着的所有会话会一起换团队，而桌面端没有任何界面碰得到它。
 *
 * ## 团章取不到时**分两种情况**，这是本函数唯一的分支
 *
 * 专家包里的团（`expertType: team`）今天在 `teamSourceOf` 里没有对应物：它有主理人
 * 与成员的正文，没有团章、黑板与编排权（`topos-expert-market` 已知口子 ⑭ 记的正是
 * 这两份并行表示）。对它抛 `TEAM_NOT_FOUND` 是错的——它明明召唤成功了，人格也换上了。
 *
 * 于是判据是「**这次召唤有没有被别的东西满足**」：`persona` 有值即那半件事已经成了，
 * 团章那一半今天没有，安静地不装是如实的降级；`persona` 也没有才是真的查无此团。
 *
 * **这条分支是向前兼容的**：格式统一之后 `teamSourceOf` 若开始把专家包的团也吐出来，
 * `text` 不再是 `null`，两半会一起装上，本函数一个字都不用改。
 */
/**
 * 名单上那一列「谁在跑」。**按稳定专家标识索引**，与成员条目上的 `expert` 对齐。
 *
 * 档案标识与专家标识多数时候相同，但允许不同（`AgentProfile.expert` 是独立一格），
 * 因此两条都认，共用同一条档案查找规则。
 * 读不到档案就一格都不写：**明确的降级**，名单回到从前的样子，不猜一个。
 */
async function memberRuntimesOf(
  workspace: WiringInput['workspace'],
  config: TeamConfig,
): Promise<MemberRuntimeLabels> {
  const source = createNodeAgentProfileSource({ dir: profileDirOf(workspace) });
  const wanted = new Set(config.members.map((member) => member.expert));
  const labels: Record<string, string> = {};
  for (const profile of await source.listProfiles()) {
    const label = memberRuntimeLabelOf(profile);
    if (label !== undefined && wanted.has(profile.expert)) {
      labels[profile.expert] = label;
    }
  }
  return labels;
}

export async function teamRuntimeOf(
  input: WiringInput,
  summon: SummonFacts,
  /**
   * 校验成员身份用的那份来源。**必须是这次真正装上的那一个**（含插件贡献的），
   * 否则一个成员写着插件带来的专家名时会被判成"没有这个专家"，而它明明在。
   */
  experts: ExpertSource,
  /** 这次按沙箱权限档位交给成员的额外可写根，由装配点统一算好。 */
  derivedWritableRoots: import('@topos/core/deploy').DerivedWritableRootsByMode | undefined,
): Promise<TeamRuntimeConfig | undefined> {
  if (summon.ref?.kind !== 'team') {
    return undefined;
  }
  const { host, workspace } = input;
  const teamName = summon.ref.id;
  const teams = teamSourceOf(workspace);
  /*
   * **来源现在吐 `TeamConfig`，不吐 `TEAM.md` 原文**（`plugin-team` 的 `TeamSource`）。
   * 随仓预制的团队住在专家包里，它的团章是主理人的正文，而那份正文装不进 `TEAM.md`
   * ——硬编一份文本表示就是把「同一个团队两份表示」又造回来（口子 ⑭）。
   * 于是这里少一步 `parseTeamConfig`：怎么读出来是来源自己的事。
   */
  const config = await teams.load(teamName);
  if (config === null) {
    if (summon.persona !== undefined) {
      return undefined;
    }
    const available = await teams.list();
    throw new HostError('TEAM_NOT_FOUND', teamNotFoundMessage(teamName, available));
  }
  /*
   * 成员引用了不存在的专家绝不能静默通过：召集出来的团队会少一个人，而少的那个人
   * 负责的活会安静地没人干。
   *
   * **不查团长**（`assertTeamMembersExist` 而不是 `assertTeamExpertsExist`）：专家团包
   * 的团长是被召唤的那一位，`dispatchableOf` 刻意不把他放进 `ExpertSource`，拿他去查
   * 必然查不到。完整那一条留给 `team_create`，理由整段写在那个函数上。
   */
  assertTeamMembersExist(config, await experts.list());
  const profiles = createNodeAgentProfileSource({ dir: profileDirOf(workspace) });
  const profileOf = async (member: TeamConfig['members'][number]): Promise<AgentProfile | null> => {
    const direct = await profiles.load(member.expert).catch(() => null);
    return (
      direct ??
      (await profiles.listProfiles()).find((candidate) => candidate.expert === member.expert) ??
      null
    );
  };
  const credentialEnv = definedEnvironment(host.env);
  return {
    actor: { team: teamName, role: 'leader' },
    config,
    /*
     * **每位成员实际由谁在跑**，交给团长的名单用。
     *
     * 实测事故：团长面对一支含本机 Claude Code 与 Codex 的小队，名单每行只有
     * 「名字 —— 稳定标识（可写）」，它判断不出这两位能不能联网、能不能跑命令，
     * 于是花了三十轮自己去抓网页、一条活都没派出去。运行方式是 Agent 档案上的**事实**，
     * 而档案只有宿主认识——`plugin-team` 只认识团队配置，所以这一份只能在这里填。
     */
    memberRuntimes: await memberRuntimesOf(workspace, config),
    /*
     * **成员执行体按名取专家用的就是这一份**（`TeamRuntimeConfig.experts`）。
     * 交下去而不是让它自己去 `workspace.experts` 取：那一层不含插件与专家包贡献的
     * 成员，于是「这个成员存不存在」在一次运行里会有两个答案——上面那句
     * `assertTeamMembersExist` 放行、派活那一刻却报「没有这个专家」。
     */
    experts,
    execution: {
      delegate: async (member) => {
        const profile = await profileOf(member);
        return profile === null
          ? undefined
          : memberDelegateFor({
              profile,
              runTask: externalRuntimeFor(host).memberTaskRunner(
                input.sessionId,
                workspace.workspaceId,
              ),
              cwd: workspace.scope.root,
              env: input.env,
              credentialEnv,
              fetcher: fetch,
            });
      },
      instructions: async (member) => (await profileOf(member))?.instructions,
    },
    /*
     * **只读的成员也要交得出产出**（理由见 `MemberStarterOptions.extraWritableRootsByMode`）。
     * 与子代理那一侧共用 `facts.derivedWritableRoots`——**同一次装配算一次**，各算各的
     * 那天两种派生运行会拿到不同的落点，而不一致没有任何一处会报错。
     */
    extraWritableRootsByMode: derivedWritableRoots,
  };
}

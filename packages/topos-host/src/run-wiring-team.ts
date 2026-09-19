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
  type MemberRuntimeLabels,
  type TeamConfig,
  type TeamRuntimeConfig,
} from '@topos/plugin-team';
import { createNodeAgentProfileSource } from '@topos/plugin-team/node';

import { memberRuntimeLabelOf } from './agent-delegate.js';
import { HostError } from './errors.js';
import type { WiringInput } from './run-wiring-types.js';
import { readSessionSummon } from './session-team.js';
import { summonedPackageOf } from './summon.js';
import { teamNotFoundMessage, teamSourceOf } from './team-source.js';

/** 这次会话召唤了谁，以及它带来的人格。 */
export interface SummonFacts {
  readonly ref: SummonRef | undefined;
  readonly persona: AgentDefinition | undefined;
}
export async function summonOf(
  input: WiringInput,
  packages: readonly LoadedExpertPackage[],
): Promise<SummonFacts> {
  const ref = await readSessionSummon(input.workspace, input.sessionId, input.host.env);
  const found = summonedPackageOf(packages, ref);
  if (ref?.kind === 'expert' && found === undefined) {
    throw new HostError(
      'SUMMON_NOT_FOUND',
      /*
       * **下一步要指向能救这条会话的那个动作。**
       *
       * 此前第一顺位写的是「请在『专家』中改选一位」——顶层导航里没有叫「专家」的
       * 地方（它是「插件」下的一个页签），而那一页上的召唤走的是 `onSummonTask`：
       * 它**新建一条任务**，救不了用户手上这条已经坏掉的会话。真正能改这条会话的
       * 是输入框 `+` 里那一档（`SummonPicker.tsx` 的「取消召唤」）。
       */
      `本会话已召唤 Agent ${ref.id}，但它已不在本机上，因此无法继续。` +
        '它多半来自一个已被移除的插件。' +
        '请在输入框的「+ → Agent」中点「取消召唤」，本会话即可继续；' +
        '若仍要用这一位，请重新装回提供它的那个插件。',
    );
  }
  return { ref, persona: found?.roster.lead };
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
 * 因此两条都认——与 `work-runtime.ts` 的 `profileOf` 同一条查找规则。
 * 读不到档案就一格都不写：**明确的降级**，名单回到从前的样子，不猜一个。
 */
async function memberRuntimesOf(
  workspace: WiringInput['workspace'],
  config: TeamConfig,
): Promise<MemberRuntimeLabels> {
  const source = createNodeAgentProfileSource({
    dir: path.join(workspace.scope.paths.dir, 'agents'),
  });
  const wanted = new Set(config.members.map((member) => member.expert));
  const labels: Record<string, string> = {};
  for (const id of await source.list()) {
    const profile = await source.load(id).catch(() => null);
    const label = profile === null ? undefined : memberRuntimeLabelOf(profile);
    if (profile !== null && label !== undefined && wanted.has(profile.expert)) {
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
  /** 这次交给成员的全部额外可写根，由装配点算好（见 `ensureDerivedWritableRoots`）。 */
  derivedWritableRoots: readonly string[] | undefined,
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
    // 在飞成员名册的**池子**：成员的中止信号由它给，不由本次运行给。
    members: host.members,
    /*
     * **只读的成员也要交得出产出**（整段理由在 `MemberStarterOptions.extraWritableRoots` 上）。
     * 与子代理那一侧共用 `facts.derivedWritableRoots`——**同一次装配算一次**，各算各的
     * 那天两种派生运行会拿到不同的落点，而不一致没有任何一处会报错。
     */
    extraWritableRoots: derivedWritableRoots,
  };
}

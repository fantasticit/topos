/**
 * **一位团队成员交给外部命令行去跑**：把外部 Agent 那套**任务**适配成团队插件那一口
 * `MemberDelegate`。
 *
 * ## 为什么不再自己拼 argv
 *
 * 这条路此前在 `agent-delegate.ts` 里自建了一整套：argv 拼装、按行解析两家的
 * stream-json、把跑砸那句话翻成人话。而外部 Agent 插件把同一件事做完了，且每一处都
 * 更靠谱：
 *
 *  - **任务正文走 stdin**，不必再防它被 `--add-dir <directories...>` 这种可变元参数吃掉
 *    （从前靠一个 `--` 分隔符挡着）；
 *  - **分片直喂解析器，从不累积全文**。自建那条走的是 `ProcessRunner`，端口在累积全文
 *    的同时给它记着一条 8MB 上限，撞上的反应是把进程**当场 SIGKILL**。实测：一位跑了
 *    七分钟的成员就这么没的，退出码 `null`、结论丢失，而摆到用户面前的是「没有交回
 *    结论……若提示未登录或额度不足，需要先完成登录」——它既没登录问题也没配额问题；
 *  - **终态由 result 帧与退出码分别判定**，错误分得开；
 *  - **进程树连孙进程一起收走**（`ProcessSupervisor`），自建那条只到直接子进程。
 *
 * ## 为什么是「任务」而不是「一次 provider 调用」
 *
 * 上一步只统一了执行层：成员不再自建 argv 与流式读者，改调 provider。但**任务层还是两套**
 * ——外部 Agent 那条路上每次派活是一个 `ExternalTask`（turns、usage、logs、git diff、
 * 可取消可恢复、执行卡与详情弹窗），而团队成员只落下一句进度 note 与一段结论。
 * 用户实测的原话：「单独 @ 外部 agent 可以看到明确的消息和使用轨迹，但是 team 里看不到，
 * 调度方式要和 external-agent 实现一致，**不要写两套逻辑**。」
 *
 * 改走任务之后那一半**一份都不用重写**：它们本来就是围绕 `ExternalTask` 长的。
 *
 * ## 这一层自己只做三件事
 *
 * 1. **把成员档案上的边界翻成授权档位**（见 {@link accessOf}）。缺了这一步，改走那条路
 *    就等于把每一位只读成员静默提升成完全放行——外部 Agent 那边的缺省是最宽档，
 *    因为它服务的是"用户刚刚亲手 @ 出来并授权的那一次"。
 * 2. **按对话交付**（`delivery: 'conversation'`）：成员的消息、用量与执行卡因此直接落进
 *    团长的对话流。少了这一格，成员跑完之后团队看板上仍然只有一行任务标题。
 * 3. **认定"有没有交回结论"**。
 *
 * 裁决见 `openspec/changes/topos-team-external-convergence/design.md`。
 */
import type { ExternalAccess, ExternalProvider } from '@topos/plugin-external-agent';
import type { AgentProfile, MemberDelegate, TeamMember } from '@topos/plugin-team';

/**
 * 跑砸那句话里带多少原文。够认出「未登录」「配额用完」这类，又不至于糊满一屏。
 *
 * **取的是尾巴，不是开头**——名字里的 `TAIL` 从前是句空话：`clip` 写的是
 * `slice(0, limit)`，砍掉的正好是命令行把失败原因写下来的那一端。一次
 * `claude --print` 的输出前 400 个字符多半是横幅与版本号，「Invalid API key」
 * 之类的话在最后一行。
 */
const TAIL_LIMIT = 400;

/**
 * 派一次任务并等它收场。**由组合根实现**（`external-agent-runtime.ts` 那份 manager），
 * 这一层只负责把成员档案翻成它的入参。
 *
 * 抽成一个函数而不是把 manager 整个交下来：这一层用得到的只有"派出去、等回来、拿结论"
 * 三件事，交整份 manager 会让它顺手拿到取消、合入、收件箱——那些是别人的职责。
 */
export type MemberTaskRunner = (request: {
  readonly profile: {
    readonly id: string;
    readonly name: string;
    readonly provider: ExternalProvider;
    readonly command: string;
    readonly enabled: true;
    readonly model?: string | undefined;
    readonly effort?: string | undefined;
  };
  readonly text: string;
  readonly project: string;
  readonly access: ExternalAccess;
  readonly delivery: 'conversation';
  /**
   * **团里的哪个位置领的这件活。**
   *
   * 与 `profile.name` 是两个问题（那一格是产品名 `Claude Code`），理由见
   * `ExternalTask.member`。少了它，同一个产品上并行跑着的两位成员在团长的对话面上
   * 是同一个人——实测 9195 条成员执行帧，每一条只说得出 `agent: "Claude Code"`。
   */
  readonly member: string;
  readonly signal: AbortSignal;
  readonly onProgress?: ((note: string) => void) | undefined;
}) => Promise<{
  readonly status: string;
  readonly text: string;
  readonly error?: string | undefined;
}>;

export interface MemberExternalDelegateOptions {
  readonly runTask: MemberTaskRunner;
  readonly profile: AgentProfile;
  /** 工作区根。成员没有自己的工作目录时就在这儿干活。 */
  readonly cwd: string;
}

/**
 * 本机命令行那几家在两个插件里的名字对不上，映射只写这一处。
 *
 * 团队那边叫 `claude-code`（产品名），外部 Agent 插件那边叫 `claude`（厂商名）；
 * 另外两家两边同名。**认不出的一律当 Claude**——这一档不会被走到（档案解析按
 * `LOCAL_AGENT_PROVIDERS` 拒收未知的那些），留着只是让这个函数是全函数。
 */
export function externalProviderOf(provider: string): ExternalProvider {
  if (provider === 'codex' || provider === 'gemini') {
    return provider;
  }
  return 'claude';
}

/**
 * **这一位在本机能做到什么份上。**
 *
 * 判据与从前自建那条逐字相同，只是落点从 argv 换成了 provider 的入参：
 * `access: 'unrestricted'` 是用户在档案里显式交出这台机器，其余按成员的 `writable`
 * 分只读与可写两档。
 *
 * 够得着的目录两条来源合成一份：**换了工作目录时工作区根要单独加回去**（素材、上传件
 * 与交付落点都在那儿，而它此刻已不在 cwd 之下），加上档案上显式列的那几个。去重并保持
 * 顺序——重复交同一个目录不报错，但会让参数变长且难读。
 */
function levelOf(profile: AgentProfile, member: TeamMember): ExternalAccess['level'] {
  if (profile.access === 'unrestricted') {
    return 'full';
  }
  return member.writable === true ? 'workspace-write' : 'read-only';
}

function accessOf(
  profile: AgentProfile,
  member: TeamMember,
  workspaceRoot: string,
): ExternalAccess {
  const level = levelOf(profile, member);
  const workdir = profile.workdir ?? workspaceRoot;
  const extraDirs = [
    ...new Set([
      ...(workdir === workspaceRoot ? [] : [workspaceRoot]),
      ...(profile.extraDirs ?? []),
    ]),
  ];
  return { level, ...(extraDirs.length === 0 ? {} : { extraDirs }) };
}

function clipTail(text: string, limit: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `…${one.slice(one.length - limit)}` : one;
}

/**
 * 没跑成那句话。**provider 自己说的优先**，它才知道这一次是怎么砸的。
 *
 * **这一层只答「发生了什么 · 为什么」，不答「下一步」**——「重新指派」这个动作只有团队
 * 那一侧知道它存在，由 `plugin-team` 的 `memberFailureReason` 统一补上。两边各写一遍的
 * 后果实测过：一段话里「重新指派」出现三次，中间还夹着一个由两处各收一次尾拼出来的
 * 「。。」。
 */
function failureOf(label: string, status: string, said: string | undefined): string {
  if (said !== undefined && said.trim() !== '') {
    return `${label} 未能完成这项任务，它返回的信息是：${clipTail(said, TAIL_LIMIT)}`;
  }
  if (status === 'cancelled') {
    return `${label} 的这一轮在交回结论前被停止`;
  }
  return `${label} 没有交回结论，通常是它在本机尚未完成登录，或启动时就退出了`;
}

export function externalMemberDelegate(options: MemberExternalDelegateOptions): MemberDelegate {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'local-cli') {
    throw new Error('Agent 不是本机运行方式');
  }
  const provider = externalProviderOf(runtime.provider);
  const label = options.profile.displayName;
  return async ({ task, signal, member, onProgress }) => {
    const outcome = await options.runTask({
      profile: {
        id: options.profile.id,
        name: label,
        provider,
        command: runtime.command,
        enabled: true,
        ...(options.profile.model === undefined ? {} : { model: options.profile.model }),
        ...(options.profile.effort === undefined ? {} : { effort: options.profile.effort }),
      },
      text: task,
      project: options.profile.workdir ?? options.cwd,
      access: accessOf(options.profile, member, options.cwd),
      // **谁领的这件活。** 产品名在 `profile.name` 上，这一格是团里的位置，两个都要。
      member: member.name,
      /*
       * **按对话交付。** 成员的消息、用量与执行卡因此直接落进团长的对话流——那正是
       * 「team 里也要能看到」那一句要的东西。少了这一格，跑完之后看板上仍然只有一行标题。
       */
      delivery: 'conversation',
      signal,
      ...(onProgress === undefined ? {} : { onProgress }),
    });
    if (outcome.status !== 'completed') {
      throw new Error(failureOf(label, outcome.status, outcome.error));
    }
    if (outcome.text.trim() === '') {
      // **不编一个结论**：跑完了却一个字都没说，正是要报出去的那件事。
      throw new Error(failureOf(label, outcome.status, outcome.error));
    }
    return outcome.text;
  };
}

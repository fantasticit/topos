/**
 * **一位团队成员交给外部命令行去跑**：把 `@topos/plugin-external-agent` 的 provider
 * 适配成团队插件那一口 `MemberDelegate`。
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
 * ## 这一层自己只做三件事
 *
 * 1. **把成员档案上的边界翻成 provider 的授权档位**（见 {@link accessOf}）。缺了这一步，
 *    改走 provider 就等于把每一位只读成员静默提升成完全放行——那边的缺省是最宽档，
 *    因为它服务的是"用户刚刚亲手 @ 出来并授权的那一次"。
 * 2. **把过程翻成一句短话**，交给团队看板。工具事件的形状问的是插件自己的投影
 *    （`createProviderPresentation`）：三家的原始事件各不相同，而那份投影已经把它们
 *    收敛成同一套工具事件了——从前是每家在本仓再写一份读者。
 * 3. **认定"有没有交回结论"**。
 */
import {
  createProviderPresentation,
  type ExternalAccess,
  type ExternalProvider,
  type ProviderAdapter,
  type ProviderEvent,
} from '@topos/plugin-external-agent';
import type { AgentProfile, MemberDelegate, TeamMember } from '@topos/plugin-team';
import type { AgentEvent } from '@topos/core';

/** 一句进度的长度上限。它是卡片上的一行，不是日志。 */
const NOTE_LIMIT = 120;

/** 跑砸那句话里带多少原文。够认出「未登录」「配额用完」这类，又不至于糊满一屏。 */
const TAIL_LIMIT = 400;

export interface MemberExternalDelegateOptions {
  readonly adapter: ProviderAdapter;
  readonly profile: AgentProfile;
  /** 工作区根。成员没有自己的工作目录时就在这儿干活。 */
  readonly cwd: string;
}

/** 本机命令行那两家在两个插件里的名字对不上，映射只写这一处。 */
export function externalProviderOf(provider: string): ExternalProvider {
  return provider === 'codex' ? 'codex' : 'claude';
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

function clip(text: string, limit: number): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `${one.slice(0, limit)}…` : one;
}

/**
 * 一条工具事件 → 一句人话。
 *
 * **一句进度里不许有命令原文**：它是发给界面直接摆出来的，而命令行里可能有令牌、路径、
 * 整段脚本。`description` 是那家命令行自己写的一句人话，有就用它，没有就只报工具名——
 * 宁可少说，不许把原文摆上屏。
 */
function noteOf(event: AgentEvent): string | undefined {
  if (event.type !== 'tool.started') {
    return undefined;
  }
  const input = event.input;
  const described =
    typeof input === 'object' && input !== null
      ? (input as { description?: unknown }).description
      : undefined;
  return typeof described === 'string' && described.trim() !== ''
    ? clip(described, NOTE_LIMIT)
    : `正在执行 ${event.name}`;
}

/** 没跑成那句话。**provider 自己说的优先**，它才知道这一次是怎么砸的。 */
function failureOf(label: string, status: string, said: string | undefined): string {
  if (said !== undefined && said.trim() !== '') {
    return `${label} 未能完成这项工作：${clip(said, TAIL_LIMIT)} 请按这句话处理后重新指派；若提示未登录或额度不足，需要先在该命令行工具里完成登录。`;
  }
  if (status === 'cancelled') {
    return `${label} 的这一轮被中断，结论没能交回。`;
  }
  return `${label} 没有交回结论。请确认它在本机可以正常启动并已完成登录，然后重新指派。`;
}

export function externalMemberDelegate(options: MemberExternalDelegateOptions): MemberDelegate {
  const runtime = options.profile.runtime;
  if (runtime.kind !== 'local-cli') {
    throw new Error('Agent 不是本机运行方式');
  }
  const provider = externalProviderOf(runtime.provider);
  return async ({ task, signal, member, workItemId, onProgress }) => {
    const access = accessOf(options.profile, member, options.cwd);
    /*
     * **够不着的目录要当场说出来，不许静默丢掉。**
     *
     * Codex 这条走的是 app-server 的 `thread/start`，而"cwd 之外还够得着哪些"在那份
     * RPC 上怎么表达，本仓**没有一手证据**（本机没装 Codex；自建那条从前用的是
     * `codex exec --add-dir`，是另一个子命令，且那也是照文档写的）。
     *
     * 静默丢掉的后果实测过：成员两个目录都够不着，四个工作项全部卡在第一步，而屏幕上
     * 一个字都没有。明确失败比那个好——用户改派给 Claude Code、或者把输入挪进工作目录，
     * 两条路都走得通，而他得先知道发生了什么。
     */
    if (provider === 'codex' && (access.extraDirs?.length ?? 0) > 0) {
      throw new Error(
        `${options.profile.displayName} 配置了工作目录之外的可访问目录，而本机 Codex 这条执行通道暂时传不了它。` +
          '请把这一位改派给 Claude Code，或把需要的内容放进它的工作目录后重新指派。',
      );
    }
    /*
     * 投影**按这一件工作项各一份**：它攒着「这次运行里已经见过哪些工具调用」，
     * 跨工作项共用会让上一件的状态决定这一件报不报那一句。
     */
    const presentation = createProviderPresentation(provider, workItemId);
    let text = '';
    let said: string | undefined;
    const emit = async (event: ProviderEvent): Promise<void> => {
      if (event.kind === 'text') {
        text += event.text;
        return;
      }
      if (event.kind === 'error') {
        said = event.message;
        return;
      }
      if (event.kind !== 'observation' || onProgress === undefined) {
        return;
      }
      for (const projected of presentation.observe(event.data).events) {
        const note = noteOf(projected);
        if (note !== undefined) {
          onProgress(note);
        }
      }
    };
    const result = await options.adapter.run({
      profile: {
        id: options.profile.id,
        name: options.profile.displayName,
        provider,
        command: runtime.command,
        enabled: true,
        ...(options.profile.model === undefined ? {} : { model: options.profile.model }),
        ...(options.profile.effort === undefined ? {} : { effort: options.profile.effort }),
      },
      cwd: options.profile.workdir ?? options.cwd,
      prompt: task,
      signal,
      access,
      emit,
    });
    const label = options.profile.displayName;
    if (result.status !== 'completed') {
      throw new Error(failureOf(label, result.status, said ?? result.error));
    }
    if (text.trim() === '') {
      // **不编一个结论**：跑完了却一个字都没说，正是要报出去的那件事。
      throw new Error(failureOf(label, result.status, said ?? result.error));
    }
    return text;
  };
}

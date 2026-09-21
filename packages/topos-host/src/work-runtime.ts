/**
 * 桌面宿主这一侧的 `assignee` 执行体装配。
 *
 * 从 `run-driver.ts` 抽出来是行数逼出来的（那个函数顶穿了 100 行上限），但这条线本来
 * 就该在：`defaultDriver` 管的是"跑一轮"，这一块管的是"派出去的活谁来跑、跑完谁收尾"，
 * 而后者的入参与出口自成一套。
 *
 * 环怎么解开、为什么收尾必须写最外层那份存储，都在 `work-executors.ts` 的文件头。
 */
import type { AgentEvent, RunContext, WorkspaceContext } from '@topos/core';
import path from 'node:path';
import { createNodeAgentProfileSource } from '@topos/plugin-team/node';
import type { AgentProfile, TeamMember } from '@topos/plugin-team';

import { definedEnvironment, memberDelegateFor } from './agent-delegate.js';
import { externalRuntimeFor } from './external-agent-runtime.js';
import { createWorkRuntime, type WorkRuntime } from './work-executors.js';
import type { ToposHost } from './host.js';

export interface WorkRuntimeInput {
  readonly host: ToposHost;
  readonly run: RunContext;
  readonly workspace: WorkspaceContext;
  /** 这台机器上跑命令要用的壳与环境表，**与 `Bash` 工具同一份**。 */
  readonly exec: {
    readonly shell: readonly string[];
    readonly env: Readonly<Record<string, string>>;
  };
  readonly submit: { readonly sessionId: string };
  readonly journal: ReturnType<ToposHost['journalOf']>;
}

export function workRuntimeFor(input: WorkRuntimeInput): WorkRuntime {
  const { host, submit, journal } = input;
  const profiles = createNodeAgentProfileSource({
    dir: path.join(input.workspace.scope.paths.dir, 'agents'),
  });
  /*
   * 读不动的档案当它不在——派活这条路上**没有档案是有定义的**（回到从前的样子），
   * 而抛出去是把一句内部解析话术送到成员卡上。
   */
  const profileOf = async (member: TeamMember): Promise<AgentProfile | null> => {
    const direct = await profiles.load(member.expert).catch(() => null);
    if (direct !== null) {
      return direct;
    }
    return (await profiles.listProfiles()).find((one) => one.expert === member.expert) ?? null;
  };
  const credentialEnv = definedEnvironment(host.env);
  return createWorkRuntime({
    run: input.run,
    // **按会话取，不按运行造**：成员活得比团长这一轮长（见 `work-executors.ts`）。
    members: host.members.of(submit.sessionId),
    memberDelegate: async (member) => {
      const profile = await profileOf(member);
      return profile === null
        ? undefined
        : memberDelegateFor({
            profile,
            /*
             * 本机命令行那条路走**外部 Agent 的任务**：进程、记账与展示都归那一套
             * （`external-agent-runtime.ts`），团队这边不再自建第二份。
             */
            runTask: externalRuntimeFor(host).memberTaskRunner(
              submit.sessionId,
              input.workspace.workspaceId,
            ),
            cwd: input.workspace.scope.root,
            env: input.exec.env,
            credentialEnv,
            fetcher: fetch,
          });
    },
    memberInstructions: async (member) => (await profileOf(member))?.instructions,
    // 作业的工作目录取工作区根——与沙箱边界同一份事实。
    cwd: input.workspace.scope.root,
    env: input.exec.env,
    // 与 `Bash` 工具**同一份**壳：两边由不同的壳解释同一条命令是查不出来的坑。
    shell: input.exec.shell,
    runner: host.process.runner,
    blobs: host.process.blobs,
    emit: (event: AgentEvent) => {
      host.emitFrame(submit.sessionId, journal.event(event));
    },
    onProblem: (message) => {
      /*
       * 「进了进行中却没人跑」与「跑完了但树没收尾」都从这里出去。**必须看得见**：
       * 只记不报的话，现象与本轮要修的那个 bug 一模一样，只是换了个成因——
       * 最会被踩到的是 `open-children`（成员建了子项没了结就报自己完成）。
       */
      host.emitFrame(
        submit.sessionId,
        journal.event({ type: 'notice', level: 'warn', code: 'WORK_DISPATCH', message }),
      );
    },
  });
}

import { randomUUID } from 'node:crypto';

import {
  assertTeamExpertsExist,
  beginRun,
  createAgent,
  createOpenAITransport,
  openSessionContext,
  parseTeamConfig,
  type AgentConfig,
  type SandboxMode,
  type TeamSuiteConfig,
  type UsageField,
  type WorkspaceContext,
} from '@topos/core';

import { createDesktopBoundary } from './boundary.js';
import { HostError } from './errors.js';
import { capabilityEnabled, HOST_ENV_KEYS, type RunDriver, type ToposHost } from './host.js';

/**
 * 本宿主的缺省轮数预算。
 *
 * 与命令行同一个数、同一条理由：`@topos/core` 的 20 是**库的**保守缺省，
 * 而一步 = 一次模型请求加上它发起的工具调用，二十步跑不完一件真活——
 * 读几个文件、拆几个工作项、派一个子代理再收回结论，二十步就到顶，
 * 随后运行以「达到最大轮数」终止，未完成的工作停在原地。
 *
 * 桌面这边尤其要大：用户看到的是一个卡在半截的回答，而界面上没有任何东西
 * 告诉他"是被预算掐断的"。真正的刹车是失败预算与用户按下的中止。
 */
const DEFAULT_TURN_BUDGET = 3000;

/**
 * 本次运行装哪些可选能力。**与命令行是同一套判断**，逐条同义。
 *
 * `@topos/core` 每块都是显式开关，不拨即整块不装，而不装的后果没有任何现象——
 * 模型的工具表里少一整批东西，它不报错，只会如实回答"我做不到"。桌面客户端
 * 那边看上去一切正常，用户只会觉得这个 agent 很弱。
 *
 * 依赖关系只在这里表达一次：流程要落成工作项子树，因此关掉工作项就一并关掉流程。
 * 团队要一份**真的定义**（点名且工作区里读得出来），点名了却找不到就如实抛错——
 * 静默退回单人会话会让用户以为自己在带队，而黑板上一个字都不会有。
 */
async function capabilitiesOf(
  host: ToposHost,
  workspace: WorkspaceContext,
): Promise<Partial<AgentConfig>> {
  const env = host.env;
  const work = capabilityEnabled(env, HOST_ENV_KEYS.work);
  const teamName = env[HOST_ENV_KEYS.team]?.trim();
  let team: TeamSuiteConfig | undefined;
  if (teamName !== undefined && teamName !== '') {
    const text = await workspace.teams.load(teamName);
    if (text === null) {
      const available = await workspace.teams.list();
      throw new HostError(
        'TEAM_NOT_FOUND',
        `没有名为 ${teamName} 的团队。${
          available.length === 0
            ? '这个工作区里一个团队都没有登记。'
            : `已登记的是：${available.join(' / ')}。`
        }`,
      );
    }
    const config = parseTeamConfig(text, teamName);
    // 引用了不存在的专家绝不能静默通过：召集出来的团队会少一个人，
    // 而少的那个人负责的活会安静地没人干。
    assertTeamExpertsExist(config, await workspace.experts.list());
    team = { actor: { team: teamName, role: 'leader' }, config };
  }
  return {
    // 记忆没有开关：桌面客户端的用户期待"上次说过的事这次还记得"，
    // 那是这个宿主的产品形态本身，不是一个可选项。
    memory: {},
    ...(work ? { work: { lifecycleId: host.lifecycleId } } : {}),
    ...(work && capabilityEnabled(env, HOST_ENV_KEYS.workflow)
      ? { workflow: { source: workspace.workflows } }
      : {}),
    ...(capabilityEnabled(env, HOST_ENV_KEYS.subagent)
      ? {
          subagent: {
            experts: workspace.experts,
            lifecycleId: host.lifecycleId,
            newId: () => randomUUID(),
            // 子代理吃同一份预算：它半路撞上限同样是"停在原地"，
            // 而父代理拿回的会是一份没做完却看着像结论的东西。
            maxTurns: DEFAULT_TURN_BUDGET,
          },
        }
      : {}),
    ...(team === undefined ? {} : { team }),
  };
}

/** 真模型循环。覆盖率不计：需要活的传输，测试用注入的 driver。 */
export const defaultDriver: RunDriver = async (host, submit) => {
  const parts = await host.requireModel();
  const session = host.sessions.require(submit.sessionId);
  host.runBudget.acquire();
  const runId = randomUUID();
  host.journalOf(submit.sessionId, runId);
  host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
  host.emitStatus(submit.sessionId, 'running');
  const workspace = await host.workspaceOf(session.workspaceId);
  const sessionCtx = openSessionContext(workspace, { sessionId: submit.sessionId });
  const run = beginRun(sessionCtx, { runId });
  host.sessions.bindAbort(submit.sessionId, () => {
    run.abort();
  });
  const transport =
    host.transport ??
    createOpenAITransport({
      baseUrl: parts.profile.baseUrl,
      apiKey: parts.apiKey,
      fillUsage: parts.profile.fillUsage as readonly UsageField[],
    });
  const journal = host.journalOf(submit.sessionId, runId);
  const agent = createAgent(run, {
    ...(await capabilitiesOf(host, workspace)),
    maxTurns: DEFAULT_TURN_BUDGET,
    modelName: parts.profile.model,
    transport,
    deploymentMode: submit.sandboxMode as SandboxMode,
    requiredEnforcement: 'partial',
    approvedMode: submit.sandboxMode as SandboxMode,
    boundary: createDesktopBoundary(workspace.scope.root, host.process.pathResolver),
    permission: async (request, context) => {
      const frame = journal.request(context.approvalId, {
        type: 'permission',
        violation: request.violation,
        ...(request.callId === undefined ? {} : { callId: request.callId }),
        ...(request.toolName === undefined ? {} : { toolName: request.toolName }),
      });
      host.emitFrame(submit.sessionId, frame);
      host.emitStatus(submit.sessionId, 'needs-input');
      return host.requests.parkPermission(submit.sessionId, context.approvalId, request);
    },
    ask: async (request) => {
      const id = randomUUID();
      const frame = journal.request(id, request);
      host.emitFrame(submit.sessionId, frame);
      host.emitStatus(submit.sessionId, 'needs-input');
      return host.requests.parkInput(submit.sessionId, id, request);
    },
    events: (event) => {
      host.emitFrame(submit.sessionId, journal.event(event));
    },
  });
  /**
   * **炸了要说出来，且不许连累进程。**
   *
   * 这个 promise 此前是裸 `void` 的：`finally` 不吃 rejection，于是模型端点断了、
   * 工具抛了、预算炸了，都会变成一个无人处理的 rejection，而 Node 22 对此的默认
   * 反应是退出进程——**整个客户端连同其余所有会话一起死**。
   *
   * 吃掉还不够：只把状态设回 `idle` 的话，一次失败和一次顺利跑完在界面上长得
   * 一模一样，用户等来的是什么都没说的沉默结束。所以错误既发成一条帧（进转录），
   * 也带进状态的 `reason`（进会话行）。
   */
  let failure: string | undefined;
  void agent
    .start({
      input: [{ type: 'user.message', text: submit.text }],
    })
    .catch((error: unknown) => {
      failure = error instanceof Error ? error.message : String(error);
      // 趁 journal 还在发：`finally` 里就把它扔了，那之后编不出帧。
      host.emitFrame(
        submit.sessionId,
        journal.event({
          type: 'error',
          error: { code: 'topos.host.run-failed', message: failure, retryable: true },
        }),
      );
    })
    .finally(() => {
      host.runBudget.release();
      host.dropJournal(submit.sessionId);
      run.dispose();
      sessionCtx.dispose();
      host.emitStatus(submit.sessionId, 'idle', failure);
      const queued = host.sessions.dequeue(submit.sessionId);
      if (queued !== undefined) {
        void host.submit(submit.sessionId, queued, submit.sandboxMode);
      }
    });
};

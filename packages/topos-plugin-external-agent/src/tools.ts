import type { SessionLog, Tool, ToolInputSchema } from '@topos/core';
import type { AgentProfile } from './ports.js';
import type { ExternalManager } from './task-manager.js';
import type { AuthorizeTask, ExternalTask } from './task-types.js';
import { errorText, record } from './providers/shared.js';
import { requiredText } from './config.js';
import { deliverExternalInbox } from './delivery.js';
import type { ExternalSessionSelection } from './session-binding.js';

export interface ExternalToolsOptions {
  readonly manager: ExternalManager;
  readonly profiles: () => Promise<readonly AgentProfile[]>;
  readonly list: () => Promise<unknown>;
  readonly createSession: (selection: ExternalSessionSelection) => Promise<string>;
  readonly ownerSessionId: string;
  readonly workspaceId: string;
  readonly project: string;
  readonly authorize: AuthorizeTask;
  readonly log: SessionLog;
  readonly signal: AbortSignal;
}

export const EXTERNAL_LIST_TOOL_NAME = 'external_agent_list';
export const EXTERNAL_DISPATCH_TOOL_NAME = 'external_agent_dispatch';
export const EXTERNAL_SEND_TOOL_NAME = 'external_agent_send';
export const EXTERNAL_INSPECT_TOOL_NAME = 'external_agent_inspect';
export const EXTERNAL_WAIT_TOOL_NAME = 'external_agent_wait';
export const EXTERNAL_CANCEL_TOOL_NAME = 'external_agent_cancel';
const TASK_ID = {
  type: 'string' as const,
  description: `任务 id，取自 ${EXTERNAL_DISPATCH_TOOL_NAME} 的返回值。`,
};
const TOOL_NAMES: Readonly<Record<string, string>> = {
  list: EXTERNAL_LIST_TOOL_NAME,
  dispatch: EXTERNAL_DISPATCH_TOOL_NAME,
  send: EXTERNAL_SEND_TOOL_NAME,
  inspect: EXTERNAL_INSPECT_TOOL_NAME,
  wait: EXTERNAL_WAIT_TOOL_NAME,
  cancel: EXTERNAL_CANCEL_TOOL_NAME,
};
const SCHEMAS: Readonly<Record<string, ToolInputSchema>> = {
  list: { type: 'object', properties: {}, required: [] },
  dispatch: {
    type: 'object',
    properties: {
      agent: {
        type: 'string',
        description: `档案 id，取自 ${EXTERNAL_LIST_TOOL_NAME} 的返回值。`,
      },
      task: { type: 'string', description: '完整的任务说明；对方不读取当前对话历史。' },
      project: { type: 'string', description: '项目目录。不给即当前工作区。' },
    },
    required: ['agent', 'task'],
  },
  send: {
    type: 'object',
    properties: {
      task_id: TASK_ID,
      instruction: { type: 'string', description: '追加的完整指令。' },
    },
    required: ['task_id', 'instruction'],
  },
  inspect: { type: 'object', properties: { task_id: TASK_ID }, required: ['task_id'] },
  wait: { type: 'object', properties: { task_id: TASK_ID }, required: ['task_id'] },
  cancel: { type: 'object', properties: { task_id: TASK_ID }, required: ['task_id'] },
};
const DESCRIPTIONS = {
  list: '列出外部 Agent 档案与检测状态。委派前先查询。',
  dispatch: '将完整任务交给外部 Agent。启动前须由用户授权本次任务；外部任务在本轮结束后继续执行。',
  send: '向外部任务追加完整指令。运行中按序排队，完成后继续原 CLI 会话。',
  inspect: '读取属于当前会话的外部任务状态、队列、结果与执行日志。',
  wait: '等待外部任务完成，最多等待 30 秒，并将已收到的持久结果写入当前会话。',
  cancel: '停止外部任务并取消未执行的追加指令。保留会话、工作树与已有结果。',
};

export function createExternalTools(options: ExternalToolsOptions): readonly Tool[] {
  return Object.entries(DESCRIPTIONS).map(([action, description]) => ({
    name: TOOL_NAMES[action]!,
    description,
    inputSchema: SCHEMAS[action]!,
    async execute(raw) {
      try {
        return { ok: true, output: JSON.stringify(await execute(action, record(raw), options)) };
      } catch (error) {
        return { ok: false, code: 'command-failed', output: errorText(error) };
      }
    },
  }));
}

async function execute(
  action: string,
  input: Record<string, unknown>,
  options: ExternalToolsOptions,
): Promise<unknown> {
  const { manager, ownerSessionId } = options;
  if (action === 'list') {
    return options.list();
  }
  if (action === 'dispatch') {
    const id = requiredText(input.agent, 'Agent 档案');
    const profile = (await options.profiles()).find((item) => item.id === id);
    if (profile === undefined) {
      throw new Error(`没有 id 为 ${id} 的档案，先调 ${EXTERNAL_LIST_TOOL_NAME}。`);
    }
    const project =
      input.project === undefined ? options.project : requiredText(input.project, '项目目录');
    const authorize = trackingDenial(options.authorize);
    const task = await manager.dispatch(
      {
        ownerSessionId,
        sessionId: await options.createSession({ agent: profile.id, project }),
        workspaceId: options.workspaceId,
        profile,
        project,
        text: requiredText(input.task, '任务'),
      },
      authorize,
    );
    if (authorize.denied()) {
      throw new Error('用户未授权本次任务，任务未启动。');
    }
    return task;
  }
  const id = requiredText(input.task_id, '任务标识');
  const task = await manager.repository.get(id, ownerSessionId, options.workspaceId);
  assertAddressable(task);
  if (action === 'send') {
    return manager.send(
      id,
      ownerSessionId,
      requiredText(input.instruction, '追加指令'),
      options.authorize,
      undefined,
      options.workspaceId,
    );
  }
  if (action === 'cancel') {
    return manager.cancel(id, ownerSessionId, options.workspaceId);
  }
  if (action === 'wait') {
    const result = await manager.wait(
      id,
      ownerSessionId,
      AbortSignal.any([options.signal, AbortSignal.timeout(30_000)]),
      options.workspaceId,
    );
    await deliverExternalInbox(manager, options.log, options.workspaceId);
    return result;
  }
  return { task, events: await manager.options.journal.read(task) };
}

/**
 * 记住用户有没有拒绝。管理器把被拒的任务落成一条 `cancelled` 记录并正常返回——那是
 * 任务账本该有的样子；但对模型而言，「用户拒绝」是这次调用的失败结局，不是一条成功
 * 返回的任务对象，否则它会接着去 `inspect` / `wait` 一条永远不会跑的任务。
 */
function trackingDenial(authorize: AuthorizeTask): AuthorizeTask & { denied(): boolean } {
  let denied = false;
  const wrapped = async (request: Parameters<AuthorizeTask>[0]): Promise<boolean> => {
    const allowed = await authorize(request);
    denied = denied || !allowed;
    return allowed;
  };
  return Object.assign(wrapped, { denied: () => denied });
}

/**
 * **成员的执行体不由这张工具面管。**
 *
 * 团队成员的那次执行以派活方的会话为 `ownerSessionId` 派出，于是它在派活方自己的对话面上
 * 与一条 `@` 出来的外部任务完全同形。而这张工具面的鉴权只问「是不是同一条会话」，
 * 于是派活方能对自己刚派出去的人按下停止——实测两次：任务起跑 5 秒与 18 秒后，
 * 模型把它当成一次「重复派发」清理掉了，成员那一侧收到的是「这一轮被中断」。
 *
 * 进程的主人只有一个（D5）：成员任务的主人是团队那边的名册票据。这里一律挡住，
 * 读写不分——`inspect` 正是上一次取消的直接诱因，它返回的那张「无主任务」把模型引到了
 * 取消上。要看它、要停它，走工作项那一面。
 */
function assertAddressable(task: ExternalTask): void {
  if (task.origin === 'member') {
    throw new Error(
      '这条任务是团队成员正在执行的工作项，不能在这里查看或停止。请在工作项中查看该成员的进展，或在工作项上停止这一项。',
    );
  }
}

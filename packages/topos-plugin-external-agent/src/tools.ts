import type { SessionLog, Tool, ToolInputSchema } from '@topos/core';
import type { AgentProfile } from './ports.js';
import type { ExternalManager } from './task-manager.js';
import type { AuthorizeTask } from './task-types.js';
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

const TEXT = { type: 'string' as const };
export const EXTERNAL_LIST_TOOL_NAME = 'external_agent_list';
export const EXTERNAL_DISPATCH_TOOL_NAME = 'external_agent_dispatch';
export const EXTERNAL_SEND_TOOL_NAME = 'external_agent_send';
export const EXTERNAL_INSPECT_TOOL_NAME = 'external_agent_inspect';
export const EXTERNAL_WAIT_TOOL_NAME = 'external_agent_wait';
export const EXTERNAL_CANCEL_TOOL_NAME = 'external_agent_cancel';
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
    properties: { agent: TEXT, task: TEXT, project: TEXT },
    required: ['agent', 'task'],
  },
  send: {
    type: 'object',
    properties: { task_id: TEXT, instruction: TEXT },
    required: ['task_id', 'instruction'],
  },
  inspect: { type: 'object', properties: { task_id: TEXT }, required: ['task_id'] },
  wait: { type: 'object', properties: { task_id: TEXT }, required: ['task_id'] },
  cancel: { type: 'object', properties: { task_id: TEXT }, required: ['task_id'] },
};
const DESCRIPTIONS = {
  list: '列出本机外部 Agent 档案与检测状态。委派前先查询。',
  dispatch:
    '将完整任务交给外部 Agent。启动前必须获得本次任务授权；外部任务在主轮次结束后继续执行。',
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
      throw new Error('找不到指定的外部 Agent 档案。');
    }
    const project =
      input.project === undefined ? options.project : requiredText(input.project, '项目目录');
    return manager.dispatch(
      {
        ownerSessionId,
        sessionId: await options.createSession({ agent: profile.id, project }),
        workspaceId: options.workspaceId,
        profile,
        project,
        text: requiredText(input.task, '任务'),
      },
      options.authorize,
    );
  }
  const id = requiredText(input.task_id, '任务标识');
  const task = await manager.repository.get(id, ownerSessionId, options.workspaceId);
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

import { createHash } from 'node:crypto';
import type { AgentProfile } from './ports.js';
import type { ExternalManager } from './task-manager.js';
import type { AuthorizeTask, ExternalTask } from './task-types.js';
import { sessionCacheKey, workspacePrefix, scopeKey } from './scope.js';

/**
 * 升级前 `@` 派发留下的句首执行者地址（输入框当年插入的 `@agent{…}`）。`@` 派发入口已删（D01），
 * 这一形状只用来拦下升级前的草稿与排队项，不再解析执行者；不扫描正文、文件引用或邮箱。
 */
export function hasLegacyAgentAddress(text: string): boolean {
  return /^\s*@agent\{[^{}|]+(?:\|[^{}]*)?\}/u.test(text);
}

export interface ConversationCommand {
  readonly admission?: import('./task-repository.js').TaskAdmissionGuard;
  readonly chain?: import('./task-types.js').TaskInstruction['chain'];
  readonly ownerSessionId: string;
  readonly workspaceId: string;
  readonly agent: string;
  readonly project: string;
  readonly text: string;
  readonly inputId?: string;
}

export function createConversationSubmitter(
  manager: ExternalManager,
  profiles: () => Promise<readonly AgentProfile[]>,
  createSession: (request: ConversationCommand) => Promise<string>,
) {
  const pending = new Map<string, Promise<ExternalTask>>();
  return (request: ConversationCommand, authorize: AuthorizeTask, signal?: AbortSignal) => {
    const key = sessionCacheKey(request.workspaceId, request.ownerSessionId);
    const previous = pending.get(key) ?? Promise.resolve();
    const result = previous
      .catch(() => undefined)
      .then(async () => {
        if (signal?.aborted) {
          throw new Error('提交已取消，请重新发送指令。');
        }
        const exclusive = manager.options.docs.runExclusive;
        if (exclusive === undefined) {
          throw new Error('外部对话提交需要互斥存储。');
        }
        return exclusive.call(
          manager.options.docs,
          `${workspacePrefix({ userId: manager.options.userId, workspaceId: request.workspaceId })}/conversation/${scopeKey(request.ownerSessionId)}.json`,
          () => submitConversation(manager, request, profiles, createSession, authorize, signal),
        ) as Promise<ExternalTask>;
      });
    pending.set(key, result);
    void result
      .finally(() => {
        if (pending.get(key) === result) {
          pending.delete(key);
        }
      })
      .catch(() => undefined);
    return result;
  };
}

async function submitConversation(
  manager: ExternalManager,
  request: ConversationCommand,
  profiles: () => Promise<readonly AgentProfile[]>,
  createSession: (request: ConversationCommand) => Promise<string>,
  authorize: AuthorizeTask,
  signal?: AbortSignal,
): Promise<ExternalTask> {
  if (signal?.aborted) {
    throw new Error('提交已取消，请重新发送指令。');
  }
  const profile = (await profiles()).find((item) => item.id === request.agent && item.enabled);
  if (profile === undefined) {
    throw new Error('Agent 运行时不存在或已停用，请检查插件配置。');
  }
  const tasks = await manager.repository.list(request.ownerSessionId, request.workspaceId);
  const task = tasks
    .filter(
      (item) =>
        item.delivery === 'conversation' &&
        item.directory.project === request.project &&
        profileKey(item.profile) === profileKey(profile),
    )
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  if (task !== undefined) {
    return manager.send(
      task.id,
      request.ownerSessionId,
      request.text,
      authorize,
      request.inputId,
      request.workspaceId,
      undefined,
      request.chain,
      request.admission,
    );
  }
  return manager.dispatch(
    {
      ownerSessionId: request.ownerSessionId,
      sessionId: await createSession(request),
      workspaceId: request.workspaceId,
      profile,
      project: request.project,
      text: request.text,
      delivery: 'conversation',
      ...(request.chain === undefined ? {} : { chain: request.chain }),
      ...(request.inputId === undefined ? {} : { inputId: request.inputId }),
    },
    authorize,
    request.admission,
  );
}

function profileKey(profile: AgentProfile): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        profile.id,
        profile.provider,
        profile.command,
        profile.model,
        profile.name,
        profile.effort,
      ]),
    )
    .digest('hex');
}
